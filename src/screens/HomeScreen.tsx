import { useCallback, useEffect, useState } from 'react';
import {
  History as HistoryIcon, Moon, Radar, Sun, UserCircle2, Users, UsersRound, Wifi, WifiOff,
} from 'lucide-react';
import { Avatar, Logo } from '../components/ui';
import { PlayPanel } from './PlayPanel';
import { FriendsPanel } from './FriendsPanel';
import { GroupsPanel } from './GroupsPanel';
import { HistoryPanel } from './HistoryPanel';
import { ProfilePanel } from './ProfilePanel';
import { api, getServerUrl } from '../lib/api';
import { getSocket } from '../lib/socket';
import type { FriendsData, GameInvite, GameState, Group, GroupMessage } from '../lib/types';
import { useAuth } from '../store/auth';
import { usePrefs } from '../store/prefs';

type Tab = 'play' | 'friends' | 'groups' | 'history' | 'profile';

const NAV: { id: Tab; label: string; icon: React.ReactNode; testId: string }[] = [
  { id: 'play', label: 'Jouer', icon: <Radar size={20} />, testId: 'nav-play' },
  { id: 'friends', label: 'Amis', icon: <Users size={20} />, testId: 'nav-friends' },
  { id: 'groups', label: 'Groupes', icon: <UsersRound size={20} />, testId: 'nav-groups' },
  { id: 'history', label: 'Historique', icon: <HistoryIcon size={20} />, testId: 'nav-history' },
  { id: 'profile', label: 'Profil', icon: <UserCircle2 size={20} />, testId: 'nav-profile' },
];

interface HomeScreenProps {
  inviteCode?: string | null;
  onInviteConsumed?: () => void;
  pendingGroupInvite?: GameInvite | null;
  onAcceptGroupInvite?: (invite: GameInvite) => Promise<void>;
  onDismissGroupInvite?: () => void;
  onEnterGame: (gameId: string, state: GameState) => void;
}

export function HomeScreen({
  inviteCode,
  onInviteConsumed,
  pendingGroupInvite,
  onAcceptGroupInvite,
  onDismissGroupInvite,
  onEnterGame,
}: HomeScreenProps) {
  const user = useAuth((s) => s.user);
  const loadMe = useAuth((s) => s.loadMe);
  const theme = usePrefs((s) => s.theme);
  const toggleTheme = usePrefs((s) => s.toggleTheme);
  const [tab, setTab] = useState<Tab>('play');
  const [friendsData, setFriendsData] = useState<FriendsData | null>(null);
  const [friendsLoading, setFriendsLoading] = useState(false);
  const [groups, setGroups] = useState<Group[]>([]);
  const [groupsLoading, setGroupsLoading] = useState(false);
  const [online, setOnline] = useState(true);

  const loadFriends = useCallback(async () => {
    setFriendsLoading(true);
    try {
      const data = await api<FriendsData>('/api/friends');
      setFriendsData(data);
    } catch { /* keep previous data */ }
    finally { setFriendsLoading(false); }
  }, []);

  const loadGroups = useCallback(async () => {
    setGroupsLoading(true);
    try {
      const data = await api<{ groups: Group[] }>('/api/groups');
      setGroups(data.groups);
    } catch { /* keep previous data */ }
    finally { setGroupsLoading(false); }
  }, []);

  useEffect(() => {
    loadMe();
    loadFriends();
    loadGroups();
  }, [loadMe, loadFriends, loadGroups]);

  useEffect(() => {
    let s;
    try { s = getSocket(); } catch { return; }
    const onFriends = () => { loadFriends(); };
    const onGroups = () => { loadGroups(); };
    const onPresence = ({ userId, online: isOn }: { userId: string; online: boolean }) => {
      setFriendsData((prev) => {
        if (!prev) return prev;
        const upd = (arr: FriendsData['friends']) => arr.map((f) => f.id === userId ? { ...f, online: isOn } : f);
        return { friends: upd(prev.friends), incoming: upd(prev.incoming), outgoing: upd(prev.outgoing) };
      });
      setGroups((prev) => prev.map((g) => g.members.some((m) => m.id === userId) ? { ...g, members: g.members.map((m) => m.id === userId ? { ...m, online: isOn } : m) } : g));
    };
    const onGroupMessage = ({ groupId, message }: { groupId: string; message: GroupMessage }) => {
      setGroups((prev) => prev.map((g) => g.id === groupId ? { ...g, lastMessage: message } : g));
    };
    const onConnect = () => { setOnline(true); loadFriends(); loadGroups(); };
    const onDisconnect = () => setOnline(false);
    s.on('friends:update', onFriends);
    s.on('groups:update', onGroups);
    s.on('presence:update', onPresence);
    s.on('group:message', onGroupMessage);
    s.on('connect', onConnect);
    s.on('disconnect', onDisconnect);
    setOnline(s.connected);
    return () => {
      s.off('friends:update', onFriends);
      s.off('groups:update', onGroups);
      s.off('presence:update', onPresence);
      s.off('group:message', onGroupMessage);
      s.off('connect', onConnect);
      s.off('disconnect', onDisconnect);
    };
  }, [loadFriends, loadGroups]);

  const serverHost = (() => { try { return new URL(getServerUrl()).host; } catch { return 'serveur local'; } })();
  const themeLabel = theme === 'light' ? 'Passer en mode sombre' : 'Passer en mode clair';

  return (
    <div className="home-shell">
      <aside className="sidebar">
        <div className="sidebar-top">
          <Logo showVersion />
          <button
            type="button"
            className="icon-btn"
            onClick={toggleTheme}
            title={themeLabel}
            aria-label={themeLabel}
            data-testid="sidebar-theme-toggle"
          >
            {theme === 'light' ? <Moon size={19} /> : <Sun size={19} />}
          </button>
        </div>
        <nav className="side-nav" aria-label="Navigation principale">
          <span className="eyebrow side-nav-label">// Navigation</span>
          {NAV.map((item) => (
            <button key={item.id} type="button" className={`side-nav-item ${tab === item.id ? 'active' : ''}`} onClick={() => setTab(item.id)} data-testid={`side-${item.testId}`}>
              {item.icon}<span>{item.label}</span>
              {item.id === 'friends' && (friendsData?.incoming.length || 0) > 0 && <span className="nav-badge">{friendsData!.incoming.length}</span>}
              {item.id === 'groups' && groups.length > 0 && <span className="tiny faint" style={{ marginLeft: 'auto' }}>{groups.length}</span>}
            </button>
          ))}
        </nav>
        <div className="sidebar-foot">
          <div className="side-user">
            <Avatar emoji={user?.emoji || '🎯'} color={user?.color} online showPresence avatarUrl={user?.avatarUrl} gravatarHash={user?.gravatarHash} />
            <div className="grow">
              <strong className="small truncate">{user?.displayName}</strong>
              <div className="tiny muted truncate">@{user?.username}</div>
            </div>
            <span className={`pill ${online ? 'lime' : 'amber'}`} style={{ padding: '3px 7px' }}>{online ? <Wifi size={11} /> : <WifiOff size={11} />}</span>
          </div>
          <div className="side-server mono tiny"><span className={`dot ${online ? 'online' : 'offline'}`} /> {serverHost}</div>
        </div>
      </aside>

      <div className="home-main">
        <header className="mobile-top">
          <Logo compact />
          <div className="row gap-6">
            <span className={`pill ${online ? 'lime' : 'amber'}`} style={{ padding: '4px 8px' }}>{online ? <Wifi size={12} /> : <WifiOff size={12} />}</span>
            <button
              type="button"
              className="icon-btn"
              onClick={toggleTheme}
              title={themeLabel}
              aria-label={themeLabel}
              data-testid="mobile-theme-toggle"
            >
              {theme === 'light' ? <Moon size={19} /> : <Sun size={19} />}
            </button>
          </div>
        </header>

        <main className="home-content" data-testid="home-content">
          {tab === 'play' && (
            <PlayPanel
              onEnterGame={onEnterGame}
              inviteCode={inviteCode}
              onInviteConsumed={onInviteConsumed}
              pendingGroupInvite={pendingGroupInvite}
              onAcceptGroupInvite={onAcceptGroupInvite}
              onDismissGroupInvite={onDismissGroupInvite}
            />
          )}
          {tab === 'friends' && <FriendsPanel data={friendsData} loading={friendsLoading} reload={loadFriends} onOpenGroups={() => setTab('groups')} />}
          {tab === 'groups' && <GroupsPanel groups={groups} friends={friendsData?.friends || []} loading={groupsLoading} reload={loadGroups} />}
          {tab === 'history' && <HistoryPanel />}
          {tab === 'profile' && <ProfilePanel />}
        </main>
      </div>

      <nav className="bottom-nav" aria-label="Navigation mobile">
        {NAV.map((item) => (
          <button key={item.id} type="button" className={`bottom-nav-item ${tab === item.id ? 'active' : ''}`} onClick={() => setTab(item.id)} data-testid={`bottom-${item.testId}`}>
            <span className="bottom-nav-icon">{item.icon}{item.id === 'friends' && (friendsData?.incoming.length || 0) > 0 && <i className="nav-dot" />}</span>
            <span>{item.label}</span>
          </button>
        ))}
      </nav>
    </div>
  );
}
