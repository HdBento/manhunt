import { useCallback, useEffect, useState } from 'react';
import { CalendarDays, Clock, History, MapPin, Route, Trophy, Users } from 'lucide-react';
import { Avatar, EmptyState, Modal, RoleBadge, Spinner } from '../components/ui';
import { CustomEmoji } from '../components/CustomEmoji';
import { ProtectedImg } from '../components/ProtectedImg';
import TrailMap from '../components/TrailMap';
import { api, mediaUrl } from '../lib/api';
import type { HistoryGame } from '../lib/types';
import { formatCoins, formatDateTime, formatDistance, formatDuration, roleLabel, winnerLabel } from '../lib/format';
import { toast } from '../store/toast';

export function HistoryPanel() {
  const [games, setGames] = useState<HistoryGame[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [selected, setSelected] = useState<HistoryGame | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api<{ games: HistoryGame[] }>('/api/games/history');
      setGames(res.games);
    } catch (err: any) {
      toast(err?.message || 'Impossible de charger l’historique.', 'danger');
      setGames([]);
    } finally { setLoading(false); }
  }, []);

  useEffect(() => { load(); }, [load]);

  return (
    <div className="panel history-panel">
      <div className="panel-head">
        <div>
          <span className="eyebrow accent">// Archives</span>
          <h2>Historique</h2>
          <p className="muted small mt-4">Revois chaque partie terminée : tracés de tous les joueurs, statistiques, économie et preuves photo.</p>
        </div>
        <button type="button" className="btn btn-ghost btn-sm" onClick={load} disabled={loading}>{loading ? <Spinner /> : <History size={15} />} Rafraîchir</button>
      </div>

      {!games && loading ? (
        <div className="card center muted"><Spinner /> Chargement de l’historique…</div>
      ) : !games || games.length === 0 ? (
        <EmptyState icon={<Route size={26} />} title="Aucune partie terminée">
          Dès qu’une manche se termine, tu retrouves ici le tracé complet du parcours, les statistiques et les preuves chiffrées.
        </EmptyState>
      ) : (
        <div className="history-grid">
          {games.map((g) => {
            const win = g.winner === 'seekers' ? 'seekers' : g.winner === 'hiders' ? 'hiders' : 'draw';
            const totalChests = g.players.reduce((s, p) => s + (p.stats.chestsOpened || 0), 0);
            const totalCoins = g.players.reduce((s, p) => s + (p.stats.coinsEarned || 0), 0);
            return (
              <article key={g.id} className={`history-card card tight win-${win}`} data-testid="history-card">
                <div className="row between top">
                  <div className="grow">
                    <span className={`pill ${win === 'seekers' ? 'orange' : win === 'hiders' ? 'cyan' : ''}`}><Trophy size={12} /> {winnerLabel(g.winner)}</span>
                    <h3 className="mt-8" style={{ fontSize: '1.28rem' }}>{g.name}</h3>
                    <p className="small muted mt-4">{g.endMessage}</p>
                  </div>
                </div>
                <div className="row wrap gap-12 mt-12 small muted">
                  <span className="row gap-4"><CalendarDays size={13} /> {formatDateTime(g.endedAt)}</span>
                  <span className="row gap-4"><Clock size={13} /> {formatDuration(g.durationMs)}</span>
                  <span className="row gap-4"><Users size={13} /> {g.playerCount} joueurs</span>
                  <span className="row gap-4"><MapPin size={13} /> {g.pingsCount} pings</span>
                  {totalChests > 0 && <span className="row gap-4"><CustomEmoji code=":chest:" size={13} /> {totalChests}</span>}
                  {totalCoins > 0 && <span className="row gap-4"><CustomEmoji code=":coin:" size={13} /> {formatCoins(totalCoins)}</span>}
                </div>
                <div className="row between mt-12">
                  <div className="avatar-stack">
                    {g.players.slice(0, 6).map((p) => <Avatar key={p.id} emoji={p.emoji} color={p.color} size="sm" avatarUrl={p.avatarUrl} gravatarHash={p.gravatarHash} />)}
                    {g.players.length > 6 && <span className="more">+{g.players.length - 6}</span>}
                  </div>
                  <div className="row gap-8">
                    {g.me && <RoleBadge role={g.me.startingRole} />}
                    <button type="button" className="btn btn-sm btn-surface" onClick={() => setSelected(g)} data-testid="history-open"><Route size={14} /> Voir le tracé</button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      <Modal open={!!selected} onClose={() => setSelected(null)} eyebrow={selected ? formatDateTime(selected.endedAt) : ''} title={selected?.name || ''} size="xwide">
        {selected && <HistoryDetail game={selected} />}
      </Modal>
    </div>
  );
}

function HistoryDetail({ game }: { game: HistoryGame }) {
  const win = game.winner === 'seekers' ? 'seekers' : game.winner === 'hiders' ? 'hiders' : 'draw';
  const photos = (game.pings || []).filter((p) => p.photoMediaId);
  const totalChests = game.players.reduce((s, p) => s + (p.stats.chestsOpened || 0), 0);
  const totalCoins = game.players.reduce((s, p) => s + (p.stats.coinsEarned || 0), 0);

  return (
    <div className="history-detail">
      <div className={`result-banner win-${win}`}>
        <span className="eyebrow">// Résultat</span>
        <h3>{winnerLabel(game.winner)}</h3>
        <p className="small">{game.endMessage}</p>
      </div>
      <div className="stat-strip mt-12">
        <div><span className="eyebrow">Durée</span><strong>{formatDuration(game.durationMs)}</strong></div>
        <div><span className="eyebrow">Joueurs</span><strong>{game.playerCount}</strong></div>
        <div><span className="eyebrow">Pings</span><strong>{game.pingsCount}</strong></div>
        <div><span className="eyebrow">Tags</span><strong>{game.tags?.length || 0}</strong></div>
      </div>
      {(totalChests > 0 || totalCoins > 0) && (
        <div className="row gap-8 wrap mt-8">
          {totalChests > 0 && <span className="pill amber"><CustomEmoji code=":chest:" size={14} /> {totalChests} coffre{totalChests > 1 ? 's' : ''} ouverts</span>}
          {totalCoins > 0 && <span className="pill amber"><CustomEmoji code=":coin:" size={14} /> {formatCoins(totalCoins)} pièces gagnées</span>}
        </div>
      )}
      <div className="mt-12">
        <TrailMap game={game} />
      </div>
      <div className="trail-legend mt-12">
        {game.players.map((p) => (
          <div key={p.id} className="trail-legend-row">
            <span className="trail-swatch" style={{ background: p.color }} />
            <Avatar emoji={p.emoji} color={p.color} size="sm" avatarUrl={p.avatarUrl} gravatarHash={p.gravatarHash} />
            <div className="grow">
              <strong className="small">{p.displayName}</strong>
              <div className="tiny muted">
                <RoleBadge role={p.startingRole} />
                {p.role !== p.startingRole ? <span className="faint"> → {roleLabel(p.role)}</span> : null}
              </div>
            </div>
            <div className="trail-legend-stats mono tiny">
              <span>{formatDistance(p.trailDistanceMeters)}</span>
              <span className="muted">
                {p.stats.pingsSent} pings · {p.stats.tagsMade} tags
                {(p.stats.chestsOpened || 0) > 0 ? ` · ${p.stats.chestsOpened} coffres` : ''}
                {(p.stats.coinsEarned || 0) > 0 ? ` · ${formatCoins(p.stats.coinsEarned)} 🪙` : ''}
              </span>
            </div>
          </div>
        ))}
      </div>
      {photos.length > 0 && (
        <div className="mt-16">
          <div className="eyebrow accent mb-8">// Preuves photo ({photos.length})</div>
          <div className="photo-grid">
            {photos.map((p) => (
              <figure key={p.id} className="photo-card">
                <ProtectedImg src={mediaUrl(p.photoMediaId!)} alt={`Photo de ${p.playerName}`} loading="lazy" />
                <figcaption><strong>{p.playerName}</strong><span>{p.note || 'Sans note'}</span></figcaption>
              </figure>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
