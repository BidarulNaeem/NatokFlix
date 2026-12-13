import { useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Edit2,
  Eye,
  EyeOff,
  Lock,
  Plus,
  Trash2,
  Unlock,
  X,
} from 'lucide-react';
import {
  deleteEpisodeAdmin,
  reorderEpisodesAdmin,
  saveEpisodeAdmin,
} from '../../lib/firestoreService';
import {
  extractYouTubeVideoId,
  formatDuration,
  SCHEMA_LIMITS,
} from '../../lib/validation';
import type { AdCampaign, Drama, Episode } from '../../types/drama';

interface EpisodeFormState {
  id?: string;
  dramaId: string;
  episodeNumber: number;
  title: string;
  titleBn: string;
  description: string;
  youtubeUrl: string;
  durationSeconds: number;
  isFree: boolean;
  isPublished: boolean;
  adCampaignId: string;
}

export function AdminEpisodesPanel({
  dramas,
  episodes,
  campaigns,
  onReload,
}: {
  dramas: Drama[];
  episodes: Episode[];
  campaigns: AdCampaign[];
  onReload: () => Promise<void>;
}) {
  const [selectedDramaId, setSelectedDramaId] = useState<string>(dramas[0]?.id || 'all');
  const [editing, setEditing] = useState<EpisodeFormState | null>(null);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const visibleEpisodes = useMemo(() => {
    const filtered =
      selectedDramaId === 'all'
        ? episodes
        : episodes.filter((e) => e.dramaId === selectedDramaId);
    return [...filtered].sort((a, b) => a.episodeNumber - b.episodeNumber);
  }, [episodes, selectedDramaId]);

  const openNew = () => {
    setErrorMsg(null);
    const targetDramaId =
      selectedDramaId !== 'all' ? selectedDramaId : dramas[0]?.id || '';
    const nextNumber =
      episodes.filter((e) => e.dramaId === targetDramaId).length + 1;
    setEditing({
      dramaId: targetDramaId,
      episodeNumber: nextNumber,
      title: '',
      titleBn: '',
      description: '',
      youtubeUrl: '',
      durationSeconds: 600,
      isFree: nextNumber === 1,
      isPublished: true,
      adCampaignId: campaigns[0]?.id || '',
    });
  };

  const openEdit = (ep: Episode) => {
    setErrorMsg(null);
    setEditing({
      id: ep.id,
      dramaId: ep.dramaId,
      episodeNumber: ep.episodeNumber,
      title: ep.title,
      titleBn: ep.titleBn || '',
      description: ep.description || '',
      youtubeUrl: ep.youtubeUrl,
      durationSeconds: ep.durationSeconds,
      isFree: ep.isFree,
      isPublished: ep.isPublished,
      adCampaignId: ep.adCampaignId || '',
    });
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    setErrorMsg(null);

    const parentDrama = dramas.find((d) => d.id === editing.dramaId);
    if (!parentDrama) {
      setErrorMsg('Please select a valid drama.');
      return;
    }

    const ytId = extractYouTubeVideoId(editing.youtubeUrl);
    if (!ytId) {
      setErrorMsg(
        'Please enter a valid YouTube Unlisted URL (watch?v=..., youtu.be/..., or /embed/...).',
      );
      return;
    }

    setSaving(true);
    try {
      await saveEpisodeAdmin({
        id: editing.id,
        dramaId: parentDrama.id,
        dramaTitle: parentDrama.title,
        dramaPosterUrl: parentDrama.posterUrl,
        episodeNumber: editing.episodeNumber,
        title: editing.title,
        titleBn: editing.titleBn,
        description: editing.description,
        youtubeUrl: editing.youtubeUrl,
        durationSeconds: editing.durationSeconds,
        isFree: editing.isFree,
        isPublished: editing.isPublished,
        adCampaignId: editing.isFree ? '' : editing.adCampaignId,
      });
      setEditing(null);
      await onReload();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save episode.');
    } finally {
      setSaving(false);
    }
  };

  const handleMove = async (index: number, direction: -1 | 1) => {
    if (selectedDramaId === 'all') return;
    const target = index + direction;
    if (target < 0 || target >= visibleEpisodes.length) return;
    const copy = [...visibleEpisodes];
    const [moved] = copy.splice(index, 1);
    copy.splice(target, 0, moved);
    await reorderEpisodesAdmin(copy);
    await onReload();
  };

  const handleTogglePublished = async (ep: Episode) => {
    await saveEpisodeAdmin({
      ...ep,
      id: ep.id,
      isPublished: !ep.isPublished,
    });
    await onReload();
  };

  const handleDelete = async (epId: string) => {
    await deleteEpisodeAdmin(epId);
    setConfirmDeleteId(null);
    await onReload();
  };

  const detectedYtId = editing ? extractYouTubeVideoId(editing.youtubeUrl) : null;

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <select
          aria-label="Filter by drama"
          value={selectedDramaId}
          onChange={(e) => setSelectedDramaId(e.target.value)}
          className="w-full sm:w-72 min-h-[40px] px-3.5 py-2 rounded-xl bg-[#141418] border border-white/10 text-sm text-white"
        >
          <option value="all">All Dramas ({episodes.length} episodes)</option>
          {dramas.map((d) => (
            <option key={d.id} value={d.id}>
              {d.title}
            </option>
          ))}
        </select>

        <button
          type="button"
          disabled={dramas.length === 0}
          onClick={openNew}
          className="min-h-[40px] px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white text-sm font-medium inline-flex items-center justify-center gap-2 shrink-0 transition-colors"
        >
          <Plus className="w-4 h-4" />
          <span>Add Episode</span>
        </button>
      </div>

      {dramas.length === 0 ? (
        <div className="rounded-2xl bg-[#141418] border border-white/10 p-10 text-center text-sm text-zinc-400">
          Create a drama first before adding episodes.
        </div>
      ) : visibleEpisodes.length === 0 ? (
        <div className="rounded-2xl bg-[#141418] border border-white/10 p-10 text-center text-sm text-zinc-400">
          No episodes found for this selection.
        </div>
      ) : (
        <div className="rounded-2xl bg-[#141418] border border-white/10 overflow-x-auto">
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="border-b border-white/10 text-xs text-zinc-400">
                <th className="py-3 px-4 font-medium">#</th>
                <th className="py-3 px-4 font-medium">Episode</th>
                <th className="py-3 px-4 font-medium">Drama</th>
                <th className="py-3 px-4 font-medium">Access</th>
                <th className="py-3 px-4 font-medium">Status</th>
                <th className="py-3 px-4 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/10">
              {visibleEpisodes.map((ep, idx) => (
                <tr key={ep.id} className="hover:bg-white/[0.02]">
                  <td className="py-3 px-4 font-mono-tabular text-zinc-300">
                    {ep.episodeNumber}
                  </td>
                  <td className="py-3 px-4 min-w-[200px]">
                    <p className="font-medium text-white truncate max-w-[240px]">{ep.title}</p>
                    <p className="text-xs text-zinc-500 font-mono-tabular">
                      {formatDuration(ep.durationSeconds)}
                    </p>
                  </td>
                  <td className="py-3 px-4 text-zinc-300 truncate max-w-[180px]">
                    {ep.dramaTitle}
                  </td>
                  <td className="py-3 px-4 whitespace-nowrap">
                    {ep.isFree ? (
                      <span className="inline-flex items-center gap-1 text-xs text-emerald-400">
                        <Unlock className="w-3.5 h-3.5" />
                        Free
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-xs text-amber-400">
                        <Lock className="w-3.5 h-3.5" />
                        Ad Locked
                      </span>
                    )}
                  </td>
                  <td className="py-3 px-4 whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => void handleTogglePublished(ep)}
                      className={`inline-flex items-center gap-1.5 text-xs font-medium px-2.5 py-1 rounded-lg border ${
                        ep.isPublished
                          ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                          : 'border-zinc-700 bg-zinc-900 text-zinc-400'
                      }`}
                    >
                      {ep.isPublished ? (
                        <>
                          <Eye className="w-3.5 h-3.5" />
                          <span>Published</span>
                        </>
                      ) : (
                        <>
                          <EyeOff className="w-3.5 h-3.5" />
                          <span>Draft</span>
                        </>
                      )}
                    </button>
                  </td>
                  <td className="py-3 px-4 text-right whitespace-nowrap">
                    <div className="inline-flex items-center gap-1.5">
                      {selectedDramaId !== 'all' && (
                        <>
                          <button
                            type="button"
                            disabled={idx === 0}
                            onClick={() => void handleMove(idx, -1)}
                            aria-label="Move episode up"
                            className="min-h-[34px] px-2 rounded-lg bg-zinc-900 border border-white/10 text-zinc-300 disabled:opacity-30"
                          >
                            <ArrowUp className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={idx === visibleEpisodes.length - 1}
                            onClick={() => void handleMove(idx, 1)}
                            aria-label="Move episode down"
                            className="min-h-[34px] px-2 rounded-lg bg-zinc-900 border border-white/10 text-zinc-300 disabled:opacity-30"
                          >
                            <ArrowDown className="w-3.5 h-3.5" />
                          </button>
                        </>
                      )}
                      <button
                        type="button"
                        onClick={() => openEdit(ep)}
                        className="min-h-[34px] px-3 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-white/10 text-xs text-zinc-200 inline-flex items-center gap-1.5"
                      >
                        <Edit2 className="w-3.5 h-3.5" />
                        <span>Edit</span>
                      </button>

                      {confirmDeleteId === ep.id ? (
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => void handleDelete(ep.id)}
                            className="min-h-[34px] px-2.5 rounded-lg bg-rose-600 text-white text-xs"
                          >
                            Confirm
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="min-h-[34px] px-2 rounded-lg bg-zinc-800 text-zinc-300 text-xs"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(ep.id)}
                          aria-label={`Delete ${ep.title}`}
                          className="min-h-[34px] px-2.5 rounded-lg bg-zinc-900 hover:bg-rose-950/60 border border-white/10 text-rose-400"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {editing && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto"
        >
          <form
            onSubmit={handleSave}
            className="w-full max-w-xl bg-[#141418] border border-white/10 rounded-2xl p-6 space-y-4 my-8"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-semibold text-white">
                {editing.id ? 'Edit Episode' : 'Add Episode'}
              </h3>
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="p-2 rounded-lg text-zinc-400 hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {errorMsg && (
              <p className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded-lg p-3">
                {errorMsg}
              </p>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <label className="block space-y-1.5 text-xs text-zinc-300">
                <span>Drama *</span>
                <select
                  value={editing.dramaId}
                  onChange={(e) => setEditing({ ...editing, dramaId: e.target.value })}
                  className="w-full min-h-[40px] px-3 py-2 rounded-xl bg-[#09090B] border border-white/10 text-sm text-white"
                >
                  {dramas.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.title}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block space-y-1.5 text-xs text-zinc-300">
                <span>Episode Number *</span>
                <input
                  type="number"
                  required
                  min={1}
                  max={1000}
                  value={editing.episodeNumber}
                  onChange={(e) =>
                    setEditing({ ...editing, episodeNumber: Number(e.target.value) || 1 })
                  }
                  className="w-full min-h-[40px] px-3 py-2 rounded-xl bg-[#09090B] border border-white/10 text-sm text-white font-mono-tabular"
                />
              </label>

              <label className="block space-y-1.5 text-xs text-zinc-300">
                <span>Title (English) *</span>
                <input
                  required
                  maxLength={SCHEMA_LIMITS.EPISODE_TITLE_MAX}
                  value={editing.title}
                  onChange={(e) => setEditing({ ...editing, title: e.target.value })}
                  className="w-full min-h-[40px] px-3 py-2 rounded-xl bg-[#09090B] border border-white/10 text-sm text-white"
                />
              </label>

              <label className="block space-y-1.5 text-xs text-zinc-300">
                <span>Title (Bengali)</span>
                <input
                  maxLength={SCHEMA_LIMITS.EPISODE_TITLE_MAX}
                  value={editing.titleBn}
                  onChange={(e) => setEditing({ ...editing, titleBn: e.target.value })}
                  className="w-full min-h-[40px] px-3 py-2 rounded-xl bg-[#09090B] border border-white/10 text-sm text-white"
                />
              </label>
            </div>

            <label className="block space-y-1.5 text-xs text-zinc-300">
              <span>YouTube Unlisted Video / Embed URL *</span>
              <input
                required
                maxLength={SCHEMA_LIMITS.YOUTUBE_URL_MAX}
                placeholder="https://www.youtube.com/watch?v=... or https://www.youtube.com/embed/..."
                value={editing.youtubeUrl}
                onChange={(e) => setEditing({ ...editing, youtubeUrl: e.target.value })}
                className="w-full min-h-[40px] px-3 py-2 rounded-xl bg-[#09090B] border border-white/10 text-sm text-white"
              />
              {editing.youtubeUrl && (
                <span
                  className={`block text-[11px] font-mono-tabular ${
                    detectedYtId ? 'text-emerald-400' : 'text-amber-400'
                  }`}
                >
                  {detectedYtId
                    ? `Valid YouTube Video ID: ${detectedYtId}`
                    : 'Enter a valid YouTube watch, youtu.be, shorts, or embed URL'}
                </span>
              )}
            </label>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <label className="block space-y-1.5 text-xs text-zinc-300">
                <span>Duration (Seconds)</span>
                <input
                  type="number"
                  min={0}
                  max={86400}
                  value={editing.durationSeconds}
                  onChange={(e) =>
                    setEditing({ ...editing, durationSeconds: Number(e.target.value) || 0 })
                  }
                  className="w-full min-h-[40px] px-3 py-2 rounded-xl bg-[#09090B] border border-white/10 text-sm text-white font-mono-tabular"
                />
              </label>

              {!editing.isFree && (
                <label className="block space-y-1.5 text-xs text-zinc-300">
                  <span>Rewarded Ad Campaign</span>
                  <select
                    value={editing.adCampaignId}
                    onChange={(e) => setEditing({ ...editing, adCampaignId: e.target.value })}
                    className="w-full min-h-[40px] px-3 py-2 rounded-xl bg-[#09090B] border border-white/10 text-sm text-white"
                  >
                    <option value="">Default Active Campaign</option>
                    {campaigns.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name} ({c.provider})
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </div>

            <label className="block space-y-1.5 text-xs text-zinc-300">
              <span>Episode Synopsis</span>
              <textarea
                rows={2}
                maxLength={SCHEMA_LIMITS.EPISODE_DESC_MAX}
                value={editing.description}
                onChange={(e) => setEditing({ ...editing, description: e.target.value })}
                className="w-full px-3 py-2 rounded-xl bg-[#09090B] border border-white/10 text-sm text-white"
              />
            </label>

            <div className="flex flex-wrap items-center gap-6 pt-1 text-sm text-zinc-200">
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={editing.isFree}
                  onChange={(e) => setEditing({ ...editing, isFree: e.target.checked })}
                  className="rounded border-zinc-700 bg-zinc-900 text-rose-600"
                />
                <span>Free Episode (No Ad Required)</span>
              </label>

              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={editing.isPublished}
                  onChange={(e) => setEditing({ ...editing, isPublished: e.target.checked })}
                  className="rounded border-zinc-700 bg-zinc-900 text-rose-600"
                />
                <span>Published</span>
              </label>
            </div>

            <div className="flex items-center justify-end gap-3 pt-4 border-t border-white/10">
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-zinc-900 border border-white/10 text-sm text-zinc-300"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="min-h-[40px] px-5 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white text-sm font-semibold"
              >
                {saving ? 'Saving...' : 'Save Episode'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
