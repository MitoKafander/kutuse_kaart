import { useState, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { X, Clock, Edit3, ThumbsUp, ThumbsDown, Star, TrendingUp, Navigation, Flag, ShieldCheck, Share2 } from 'lucide-react';
import { shareStation } from '../utils/share';
import { LineChart, Line, XAxis, YAxis, Tooltip, ResponsiveContainer } from 'recharts';
import { supabase } from '../supabase';
import i18n from '../i18n';
import { getStationDisplayName, getEffectiveTimestamp, isPriceExpired, FRESH_HOURS, fuelLabel, getReporter, formatPrice, formatConverted, type ReporterMap, type FxRates } from '../utils';
import { currencyForCountry, type CurrencyCode } from '../constants/countries';

// Logged-in users can re-confirm an already-up vote after this window. Each
// re-confirm UPDATEs the existing vote row's created_at so the freshness math
// (max(reported_at, latest upvote)) picks up the refresh — letting drivers
// signal "yes, this price is still current" on a return commute without
// blowing up the upvote count.
const VOTE_REFRESH_COOLDOWN_HOURS = 4;
const VOTE_REFRESH_COOLDOWN_MS = VOTE_REFRESH_COOLDOWN_HOURS * 60 * 60 * 1000;

export function StationDrawer({
  station,
  prices,
  allVotes,
  reporterMap,
  session,
  isOpen,
  onClose,
  onOpenPriceForm,
  isAdmin,
  onOpenAdminPriceForm,
  onOpenReport,
  onVoteSubmitted,
  isFavorite,
  onToggleFavorite,
  homeCurrency = 'EUR',
  fxRates = {},
}: {
  station: any,
  /** The viewer's own currency. A cross-border station gets an '≈' footnote. */
  homeCurrency?: CurrencyCode,
  fxRates?: FxRates,
  prices: any[],
  allVotes: any[],
  reporterMap?: ReporterMap,
  session: any,
  isOpen: boolean,
  onClose: () => void,
  onOpenPriceForm: () => void,
  // Owner-only: opens the admin price modal locked onto this station,
  // bypassing the geo/band guards. Undefined/false for everyone else.
  isAdmin?: boolean,
  onOpenAdminPriceForm?: () => void,
  onOpenReport?: () => void,
  onVoteSubmitted: () => void,
  isFavorite: boolean,
  onToggleFavorite: () => void
}) {
  const { t } = useTranslation();
  // One station, so one currency for everything this drawer renders.
  const currency = currencyForCountry(station?.country);
  const [showHistory, setShowHistory] = useState(false);
  const [historyFuelType, setHistoryFuelType] = useState('Bensiin 95');
  const [voteConfirm, setVoteConfirm] = useState<string | null>(null);
  // "Link copied" — only where the native share sheet does not exist (desktop).
  const [shareCopied, setShareCopied] = useState(false);
  useEffect(() => {
    if (!shareCopied) return;
    const tm = setTimeout(() => setShareCopied(false), 1800);
    return () => clearTimeout(tm);
  }, [shareCopied]);
  const [cooldownToast, setCooldownToast] = useState<{ priceId: string; remainingMin: number } | null>(null);

  // Escape-key dismiss — matches the modal pattern used elsewhere in the app.
  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  // Clear the vote-confirm toast after 2s with proper cleanup so the callback
  // doesn't fire on an unmounted drawer (prev: raw setTimeout in the handler).
  useEffect(() => {
    if (!voteConfirm) return;
    const t = setTimeout(() => setVoteConfirm(null), 2000);
    return () => clearTimeout(t);
  }, [voteConfirm]);

  useEffect(() => {
    if (!cooldownToast) return;
    const tm = setTimeout(() => setCooldownToast(null), 2500);
    return () => clearTimeout(tm);
  }, [cooldownToast]);

  if (!isOpen || !station) return null;

  const getAgeColor = (price: any) => {
    const effectiveDate = getEffectiveTimestamp(price, allVotes);
    // eslint-disable-next-line react-hooks/purity -- relative-time label; Date.now() is the intended source of "now" for display freshness.
    const ageInHours = (Date.now() - effectiveDate.getTime()) / (1000 * 60 * 60);
    if (ageInHours < 1) return 'var(--color-fresh)';
    if (ageInHours < FRESH_HOURS) return 'var(--color-fresh)';
    if (ageInHours < 24) return 'var(--color-warning)';
    return 'var(--color-text-muted)';
  };

  const getAgeText = (price: any) => {
    const effectiveDate = getEffectiveTimestamp(price, allVotes);
    // eslint-disable-next-line react-hooks/purity -- relative-time label; Date.now() is the intended source of "now" for display freshness.
    const ageInHours = (Date.now() - effectiveDate.getTime()) / (1000 * 60 * 60);

    if (ageInHours > 24) return t('time.expired');
    if (ageInHours < 1) return t('time.justNow');

    const d = effectiveDate;
    const timeStr = d.toLocaleTimeString(i18n.language, { hour: '2-digit', minute: '2-digit' });

    if (ageInHours < 24 && new Date().getDate() === d.getDate()) {
       return t('time.today', { time: timeStr });
    } else if (ageInHours < 48) {
       return t('time.yesterday', { time: timeStr });
    }

    return `${d.getDate()}.${d.getMonth() + 1}.${d.getFullYear()}`;
  };

  const handleVote = async (priceId: string, voteType: 'up' | 'down') => {
    const userId = session?.user?.id || null;
    
    // For anonymous users, use localStorage to prevent double-voting
    if (!userId) {
      const votedKey = `voted_${priceId}`;
      if (localStorage.getItem(votedKey)) {
        return; // Silently ignore duplicate anonymous vote
      }
      const { error } = await supabase.from('votes').insert(
        { price_id: priceId, user_id: null, vote_type: voteType }
      );
      if (error) {
        // Phase 71 caps anonymous votes (an hourly/daily pool, and 2 per price).
        alert(error.message.includes('rate limit')
          ? t('stationDrawer.voteRateLimited')
          : t('stationDrawer.voteFailed') + ' ' + error.message);
      } else {
        localStorage.setItem(votedKey, voteType);
        onVoteSubmitted();
      }
      return;
    }
    
    // Logged-in users: check if they already voted, then update or insert
    const { data: existing } = await supabase
      .from('votes')
      .select('id, vote_type, created_at')
      .eq('price_id', priceId)
      .eq('user_id', userId)
      .maybeSingle();

    // Re-confirming an already-up vote inside the cooldown window: surface a
    // hint toast instead of silently no-opping. Outside the window, the UPDATE
    // below bumps created_at so getEffectiveTimestamp() picks up the refresh.
    if (existing && voteType === 'up' && existing.vote_type === 'up') {
      // eslint-disable-next-line react-hooks/purity -- event handler reading current time to compute cooldown remaining.
      const ageMs = Date.now() - new Date(existing.created_at).getTime();
      if (ageMs < VOTE_REFRESH_COOLDOWN_MS) {
        const remainingMin = Math.max(1, Math.ceil((VOTE_REFRESH_COOLDOWN_MS - ageMs) / 60000));
        setCooldownToast({ priceId, remainingMin });
        return;
      }
    }

    let error;
    if (existing) {
      ({ error } = await supabase.from('votes')
        .update({ vote_type: voteType, created_at: new Date().toISOString() })
        .eq('id', existing.id));
    } else {
      ({ error } = await supabase.from('votes')
        .insert({ price_id: priceId, user_id: userId, vote_type: voteType }));
    }
    
    if (error) {
      console.error("Vote failed", error);
      alert(t('stationDrawer.voteFailed') + ' ' + error.message);
    } else {
      onVoteSubmitted();
      if (voteType === 'up') setVoteConfirm(priceId);
    }
  };

  const calculateScore = (priceId: string) => {
    const priceVotes = allVotes.filter(v => v.price_id === priceId);
    let score = 0;
    priceVotes.forEach(v => {
      if (v.vote_type === 'up') score += 1;
      if (v.vote_type === 'down') score -= 1;
    });
    return score;
  };

  const getUserVote = (priceId: string) => {
    if (!session) return null;
    const vote = allVotes.find(v => v.price_id === priceId && v.user_id === session.user.id);
    return vote ? vote.vote_type : null;
  };

  const DOWNVOTE_THRESHOLD = -3; // Hide price if net score is this or worse
  const fuelTypes = ["Bensiin 95", "Bensiin 98", "Diisel", "LPG"];

  return (
    <>
    <div onClick={e => e.stopPropagation()} className="glass-panel animate-slide-up" role="dialog" aria-modal="true" style={{
      position: 'absolute',
      bottom: 0, left: 0, right: 0,
      zIndex: 1000,
      backgroundColor: 'var(--color-bg)',
      borderBottomLeftRadius: 0,
      borderBottomRightRadius: 0,
      padding: '24px 24px calc(24px + env(safe-area-inset-bottom)) 24px',
      boxShadow: '0 -8px 32px rgba(0,0,0,0.4)',
    }}>
      <div className="flex-between" style={{ marginBottom: '8px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flex: 1, minWidth: 0 }}>
          <button onClick={onToggleFavorite} style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 0, flexShrink: 0 }}>
            <Star size={22} fill={isFavorite ? '#f59e0b' : 'none'} color={isFavorite ? '#f59e0b' : 'var(--color-text-muted)'} />
          </button>
          <h2 className="heading-1" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{getStationDisplayName(station)}</h2>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: '4px', flexShrink: 0 }}>
          {/* In the header, not the action row: that row is already full on a
              phone, and share-next-to-close is a pattern people know. */}
          <button
            onClick={async () => {
              const outcome = await shareStation({ station, prices, votes: allVotes, t, context: 'drawer' });
              if (outcome === 'copied') setShareCopied(true);
            }}
            aria-label={t('share.button')}
            title={t('share.button')}
            style={{ background: 'none', border: 'none', color: 'var(--color-text)', cursor: 'pointer', padding: '4px' }}
          >
            <Share2 size={21} />
          </button>
          <button onClick={onClose} aria-label={t('common.close')} style={{ background: 'none', border: 'none', color: 'var(--color-text)', cursor: 'pointer' }}>
            <X size={24} />
          </button>
        </div>
      </div>
      {shareCopied && (
        <div role="status" style={{
          position: 'absolute', top: '8px', left: '50%', transform: 'translateX(-50%)',
          background: 'var(--color-surface)', border: '1px solid var(--color-surface-border)',
          borderRadius: '10px', padding: '6px 12px', fontSize: '0.85rem', color: 'var(--color-text)',
          boxShadow: '0 6px 18px rgba(0,0,0,0.35)', whiteSpace: 'nowrap',
        }}>
          {t('share.copied')}
        </div>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px', marginTop: '24px' }}>
        {fuelTypes.map(type => {
          const recentPrice = prices
            .filter(p => p.fuel_type === type)
            .sort((a, b) => new Date(b.reported_at).getTime() - new Date(a.reported_at).getTime())[0];

          const score = recentPrice ? calculateScore(recentPrice.id) : 0;
          const userVote = recentPrice ? getUserVote(recentPrice.id) : null;
          const isDisputed = score <= DOWNVOTE_THRESHOLD;
          const isExpired = recentPrice ? isPriceExpired(recentPrice, allVotes) : false;

          return (
            <div key={type} style={{
              background: 'var(--color-surface)',
              border: `1px solid ${isDisputed || isExpired ? 'var(--color-surface-border)' : (recentPrice ? getAgeColor(recentPrice) : 'var(--color-surface-border)')}`,
              borderRadius: 'var(--radius-md)',
              padding: '16px',
              position: 'relative',
              opacity: isDisputed || isExpired ? 0.5 : 1,
            }}>
              <div style={{ fontSize: '0.9rem', color: 'var(--color-text-muted)', marginBottom: '8px' }}>{fuelLabel(type, t)}</div>
              <div style={{ fontSize: '1.4rem', fontWeight: '700' }}>
                {!recentPrice || isDisputed ? '---' : formatPrice(recentPrice.price, currency)}
              </div>
              {/* A footnote, never the headline: the pump figure above is what
                  the driver pays. Absent when the currencies match or no rate is
                  known — an unmarked guess would be worse than silence. */}
              {recentPrice && !isDisputed && (() => {
                const approx = formatConverted(recentPrice.price, currency, homeCurrency, fxRates);
                return approx && (
                  <div style={{ fontSize: '0.72rem', color: 'var(--color-text-muted)', marginTop: 2 }}>
                    {approx}
                  </div>
                );
              })()}

              {/* Disputed label */}
              {recentPrice && isDisputed && (
                <div style={{ display: 'flex', alignItems: 'center', gap: '4px', fontSize: '0.75rem', color: 'var(--color-stale)', marginTop: '8px' }}>
                  <span>⚠ {t('stationDrawer.disputed')}</span>
                </div>
              )}

              {/* Expired label */}
              {recentPrice && !isDisputed && isExpired && (
                <div style={{ display: 'flex', alignItems: 'center', gap: '4px', fontSize: '0.75rem', color: 'var(--color-text-muted)', marginTop: '8px' }}>
                  <Clock size={12} />
                  <span>{t('time.expired')}</span>
                </div>
              )}

              {/* Timestamp — only show if not disputed and not expired */}
              {recentPrice && !isDisputed && !isExpired && (
                <div style={{ display: 'flex', alignItems: 'center', gap: '4px', fontSize: '0.8rem', color: getAgeColor(recentPrice), marginTop: '8px' }}>
                  <Clock size={12} />
                  <span>{getAgeText(recentPrice)}</span>
                </div>
              )}

              {/* Reporter credit — attribution for who submitted this price. */}
              {recentPrice && !isDisputed && (
                <div style={{ fontSize: '0.72rem', color: 'var(--color-text-muted)', marginTop: '6px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {t('price.reportedBy', { name: getReporter(recentPrice.user_id, reporterMap, t) })}
                </div>
              )}

              {/* Vote confirmation toast */}
              {voteConfirm === recentPrice?.id && (
                <div style={{
                  position: 'absolute', top: '50%', left: '50%', transform: 'translate(-50%, -50%)',
                  background: 'rgba(16, 185, 129, 0.9)', color: '#fff', padding: '6px 12px',
                  borderRadius: '8px', fontSize: '0.8rem', fontWeight: '600', whiteSpace: 'nowrap',
                  zIndex: 10, pointerEvents: 'none'
                }}>
                  {t('stationDrawer.priceConfirmed')}
                </div>
              )}

              {cooldownToast && recentPrice && cooldownToast.priceId === recentPrice.id && (
                <div style={{
                  position: 'absolute', top: '50%', left: '50%', transform: 'translate(-50%, -50%)',
                  background: 'rgba(100, 116, 139, 0.92)', color: '#fff', padding: '6px 12px',
                  borderRadius: '8px', fontSize: '0.75rem', fontWeight: '600', whiteSpace: 'nowrap',
                  zIndex: 10, pointerEvents: 'none', textAlign: 'center', maxWidth: '90%'
                }}>
                  {cooldownToast.remainingMin >= 60
                    ? t('stationDrawer.confirmCooldownHours', { hours: Math.floor(cooldownToast.remainingMin / 60) })
                    : t('stationDrawer.confirmCooldownMinutes', { minutes: cooldownToast.remainingMin })}
                </div>
              )}

              {/* Voting Cluster */}
              {recentPrice && (
                <div style={{ position: 'absolute', top: '12px', right: '12px', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '4px' }}>
                  <button
                    onClick={() => handleVote(recentPrice.id, 'up')}
                    aria-label={t('stationDrawer.aria.confirm')}
                    aria-pressed={userVote === 'up'}
                    style={{ background: 'none', border: 'none', cursor: 'pointer', color: userVote === 'up' ? 'var(--color-fresh)' : 'var(--color-text-muted)' }}
                  ><ThumbsUp size={16} /></button>

                  <span style={{ fontSize: '0.9rem', fontWeight: 'bold', color: score > 0 ? 'var(--color-fresh)' : (score < 0 ? 'var(--color-stale)' : 'var(--color-text-muted)') }}>
                    {score > 0 ? `+${score}` : score}
                  </span>

                  <button
                    onClick={() => handleVote(recentPrice.id, 'down')}
                    aria-label={t('stationDrawer.aria.dispute')}
                    aria-pressed={userVote === 'down'}
                    style={{ background: 'none', border: 'none', cursor: 'pointer', color: userVote === 'down' ? 'var(--color-stale)' : 'var(--color-text-muted)' }}
                  ><ThumbsDown size={16} /></button>
                </div>
              )}

            </div>
          );
        })}
      </div>

      {showHistory && (
        <div style={{ marginTop: '24px', background: 'var(--color-surface)', padding: '16px', borderRadius: 'var(--radius-md)', border: '1px solid var(--color-surface-border)' }}>
          <div style={{ display: 'flex', gap: '8px', marginBottom: '16px', flexWrap: 'wrap' }}>
            {fuelTypes.map(type => (
              <button
                key={type}
                onClick={() => setHistoryFuelType(type)}
                style={{
                  padding: '6px 12px', borderRadius: '16px', fontSize: '0.8rem', fontWeight: 500, cursor: 'pointer',
                  background: historyFuelType === type ? 'var(--color-primary-glow)' : 'transparent',
                  border: `1px solid ${historyFuelType === type ? 'var(--color-primary)' : 'var(--color-surface-border)'}`,
                  color: historyFuelType === type ? 'var(--color-primary)' : 'var(--color-text-muted)'
                }}
              >
                {fuelLabel(type, t)}
              </button>
            ))}
          </div>
          
          <div style={{ height: '200px', width: '100%', position: 'relative' }}>
            {(() => {
              const historyData = prices
                .filter(p => p.fuel_type === historyFuelType && p.station_id === station.id)
                .sort((a, b) => new Date(a.reported_at).getTime() - new Date(b.reported_at).getTime());

              if (historyData.length < 2) {
                return (
                  <div className="flex-center" style={{ height: '100%', color: 'var(--color-text-muted)', fontSize: '0.9rem' }}>
                    {t('stationDrawer.notEnoughHistory')}
                  </div>
                );
              }

              return (
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={historyData} margin={{ top: 5, right: 5, left: -20, bottom: 0 }}>
                    <XAxis 
                      dataKey="reported_at" 
                      tickFormatter={(val) => {
                        const d = new Date(val);
                        return `${d.getDate()}.${d.getMonth() + 1}`;
                      }}
                      stroke="var(--color-text-muted)"
                      fontSize={11}
                      tickLine={false}
                      axisLine={false}
                    />
                    <YAxis 
                      domain={['auto', 'auto']}
                      tickFormatter={(val) => formatPrice(val, currency, 2)}
                      stroke="var(--color-text-muted)"
                      fontSize={11}
                      tickLine={false}
                      axisLine={false}
                      width={50}
                    />
                    <Tooltip 
                      contentStyle={{ background: 'var(--color-bg)', border: '1px solid var(--color-surface-border)', borderRadius: '8px' }}
                      itemStyle={{ color: 'var(--color-primary)', fontWeight: 'bold' }}
                      formatter={(value: any) => [formatPrice(Number(value), currency), t('stationDrawer.priceLabel')]}
                      labelFormatter={(label) => new Date(label).toLocaleString(i18n.language, { dateStyle: 'medium', timeStyle: 'short' })}
                    />
                    <Line 
                      type="monotone" 
                      dataKey="price" 
                      stroke="var(--color-primary)" 
                      strokeWidth={3} 
                      dot={{ fill: 'var(--color-primary)', r: 3, strokeWidth: 0 }} 
                      activeDot={{ r: 6, fill: '#fff', stroke: 'var(--color-primary)', strokeWidth: 2 }}
                    />
                  </LineChart>
                </ResponsiveContainer>
              );
            })()}
          </div>
        </div>
      )}

      <div style={{ display: 'flex', gap: '12px', marginTop: '24px' }}>
        <button
          style={{
            background: showHistory ? 'var(--color-surface)' : 'transparent',
            color: showHistory ? 'var(--color-primary)' : 'var(--color-text)',
            border: '1px solid',
            borderColor: showHistory ? 'var(--color-primary)' : 'var(--color-surface-border)',
            borderRadius: 'var(--radius-md)',
            padding: '16px', fontSize: '1rem', fontWeight: '500', flexShrink: 0, cursor: 'pointer',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            width: '48px'
          }}
          onClick={() => setShowHistory(!showHistory)}
          title={t('stationDrawer.titles.history')}
        >
          <TrendingUp size={20} />
        </button>

        <button
          style={{
            background: 'transparent',
            color: 'var(--color-text)',
            border: '1px solid var(--color-surface-border)',
            borderRadius: 'var(--radius-md)',
            padding: '16px', fontSize: '1rem', fontWeight: '500', flexShrink: 0, cursor: 'pointer',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            width: '48px'
          }}
          onClick={() => window.open(
            `https://www.google.com/maps/dir/?api=1&destination=${station.latitude},${station.longitude}`,
            '_blank'
          )}
          title={t('stationDrawer.titles.navigate')}
        >
          <Navigation size={20} />
        </button>

        <button
          style={{
            background: 'var(--color-primary)', color: 'white', border: 'none', borderRadius: 'var(--radius-md)',
            padding: '16px', fontSize: '1.1rem', fontWeight: '600', flex: 1, cursor: 'pointer',
            display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px'
          }}
          onClick={onOpenPriceForm}
        >
          <Edit3 size={20} />
          {t('stationDrawer.updatePrices')}
        </button>
      </div>

      {/* Owner-only: add a price to THIS station bypassing the geo/band guards
          (phase 62). Only rendered for the admin uid. */}
      {isAdmin && onOpenAdminPriceForm && (
        <button
          onClick={onOpenAdminPriceForm}
          style={{
            marginTop: '10px', width: '100%', background: 'transparent',
            color: '#fb923c', border: '1px solid #fb923c', borderRadius: 'var(--radius-md)',
            padding: '12px', fontSize: '0.95rem', fontWeight: 600, cursor: 'pointer',
            display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px',
          }}
        >
          <ShieldCheck size={18} /> Admin: lisa hind (bypass)
        </button>
      )}

      {/* Subdued "Report this station" link for signed-in users only.
          Anon users can't submit reports (RLS rejects), so hide the entry
          rather than nag them with a sign-in prompt on a low-frequency
          action. */}
      {session?.user && onOpenReport && (
        <button
          onClick={onOpenReport}
          style={{
            marginTop: '14px',
            background: 'none',
            border: 'none',
            color: 'var(--color-text-muted)',
            fontSize: '0.82rem',
            cursor: 'pointer',
            display: 'flex',
            alignItems: 'center',
            gap: '6px',
            padding: '4px 0',
            alignSelf: 'flex-start',
          }}
        >
          <Flag size={13} /> {t('stationDrawer.reportLink')}
        </button>
      )}
    </div>
    </>
  );
}
