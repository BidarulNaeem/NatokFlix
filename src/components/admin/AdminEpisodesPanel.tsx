import { useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Edit2,
  Eye,
  EyeOff,
  FolderOpen,
  Lock,
  Plus,
  Trash2,
  Unlock,
  X,
} from 'lucide-react';
import { formatReadableFirestoreError } from '../../lib/firebase';
import {
  deleteEpisodeAdmin,
  reorderEpisodesAdmin,
  setEpisodePublishedAdmin,
} from '../../lib/firestoreService';
import { formatDuration, getEpisodeSourceDisplay } from '../../lib/validation';
import type { AdCampaign, Drama, Episode } from '../../types/drama';
import {
  buildEditEpisodeState,
  buildNewEpisodeState,
  EpisodeFormModal,
  type EpisodeFormState,
} from './EpisodeFormModal';

export function AdminEpisodesPanel({
  dramas,
  episodes,
  campaigns,
  onOpenDramaManager,
  onReload,
}: {
  dramas: Drama[];
  episodes: Episode[];
  campaigns: AdCampaign[];
  onOpenDramaManager?: (dramaId: string) => void;
  onReload: () => Promise<void>;
}) {
  const [selectedDramaId, setSelectedDramaId] = useState<string>(dramas[0]?.id || 'all');
  const [modalState, setModalState] = useState<EpisodeFormState | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Episode | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [publishingId, setPublishingId] = useState<string | null>(null);
  const [reordering, setReordering] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  const visibleEpisodes = useMemo(() => {
    const filtered =
      selectedDramaId === 'all'
        ? episodes
        : episodes.filter((e) => e.dramaId === selectedDramaId);
    return [...filtered].sort((a, b) => a.episodeNumber - b.episodeNumber);
  }, [episodes, selectedDramaId]);

  const openNew = () => {
    setErrorMsg(null);
    setToastMsg(null);
    const targetDramaId =
      selectedDramaId !== 'all' ? selectedDramaId : dramas[0]?.id || '';
    const dramaEps = episodes.filter((e) => e.dramaId === targetDramaId);
    const nextNumber =
      dramaEps.reduce((max, e) => Math.max(max, e.episodeNumber), 0) + 1;
    setModalState(buildNewEpisodeState(targetDramaId, nextNumber, campaigns[0]?.id || ''));
  };

  const handleMove = async (index: number, direction: -1 | 1) => {
    if (selectedDramaId === 'all' || reordering) return;
    const target = index + direction;
    if (target < 0 || target >= visibleEpisodes.length) return;
    const copy = [...visibleEpisodes];
    const [moved] = copy.splice(index, 1);
    copy.splice(target, 0, moved);
    setReordering(true);
    setErrorMsg(null);
    setToastMsg(null);
    try {
      await reorderEpisodesAdmin(copy, selectedDramaId);
      await onReload();
      setToastMsg('Episode order saved permanently to Firestore.');
    } catch (err) {
      setErrorMsg(formatReadableFirestoreError(err, 'Failed to reorder episodes.'));
    } finally {
      setReordering(false);
    }
  };

  const handleTogglePublished = async (ep: Episode) => {
    if (publishingId) return;
    setPublishingId(ep.id);
    setErrorMsg(null);
    setToastMsg(null);
    const nextPublished = !ep.isPublished;
    try {
      await setEpisodePublishedAdmin(ep.id, nextPublished);
      await onReload();
      setToastMsg(
        nextPublished
          ? `Episode ${ep.episodeNumber} ("${ep.title}") is now published in Firestore.`
          : `Episode ${ep.episodeNumber} ("${ep.title}") moved to Draft in Firestore.`,
      );
    } catch (err) {
      setErrorMsg(formatReadableFirestoreError(err, 'Failed to update publish status.'));
    } finally {
      setPublishingId(null);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget || deleting) return;
    setDeleting(true);
    setErrorMsg(null);
    setToastMsg(null);
    const deletedTitle = deleteTarget.title;
    try {
      await deleteEpisodeAdmin(deleteTarget.id);
      setDeleteTarget(null);
      await onReload();
      setToastMsg(`Episode "${deletedTitle}" was deleted from Firestore.`);
    } catch (err) {
      setErrorMsg(formatReadableFirestoreError(err, 'Failed to delete episode.'));
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="space-y-5">
      {toastMsg && (
        <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/30 p-3.5 text-xs text-emerald-200 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            <span>{toastMsg}</span>
          </div>
          <button
            type="button"
            onClick={() => setToastMsg(null)}
            aria-label="Dismiss notification"
            className="text-emerald-300 hover:text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {errorMsg && (
        <div
          role="alert"
          className="rounded-xl bg-rose-500/10 border border-rose-500/30 p-3.5 text-xs text-rose-200 flex items-center justify-between gap-3"
        >
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
            <span>{errorMsg}</span>
          </div>
          <button
            type="button"
            onClick={() => setErrorMsg(null)}
            aria-label="Dismiss error"
            className="text-rose-300 hover:text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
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

          {selectedDramaId !== 'all' && onOpenDramaManager && (
            <button
              type="button"
              onClick={() => onOpenDramaManager(selectedDramaId)}
              className="min-h-[40px] px-3.5 py-2 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-white/10 text-xs sm:text-sm text-zinc-200 inline-flex items-center gap-2 transition-colors"
            >
              <FolderOpen className="w-4 h-4 text-rose-400" />
              <span>Open Drama Workspace</span>
            </button>
          )}
        </div>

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
                <th className="py-3 px-4 font-medium">Video Source</th>
                <th className="py-3 px-4 font-medium">Access</th>
                <th className="py-3 px-4 font-medium">Status</th>
                <th className="py-3 px-4 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/10">
              {visibleEpisodes.map((ep, idx) => {
                const sourceLabel = getEpisodeSourceDisplay(ep);
                const toggling = publishingId === ep.id;
                return (
                  <tr key={ep.id} className="hover:bg-white/[0.02]">
                    <td className="py-3 px-4 font-mono-tabular text-zinc-300">
                      {String(ep.episodeNumber).padStart(2, '0')}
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
                    <td className="py-3 px-4 text-xs text-zinc-400 font-mono-tabular whitespace-nowrap">
                      {sourceLabel}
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
                        disabled={Boolean(publishingId)}
                        onClick={() => void handleTogglePublished(ep)}
                        className={`inline-flex items-center gap-1.5 text-xs font-medium px-2.5 py-1 rounded-lg border disabled:opacity-50 ${
                          ep.isPublished
                            ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                            : 'border-zinc-700 bg-zinc-900 text-zinc-400'
                        }`}
                      >
                        {toggling ? (
                          <span>Saving...</span>
                        ) : ep.isPublished ? (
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
                              disabled={reordering || idx === 0}
                              onClick={() => void handleMove(idx, -1)}
                              aria-label="Move episode up"
                              className="min-h-[34px] px-2 rounded-lg bg-zinc-900 border border-white/10 text-zinc-300 disabled:opacity-30"
                            >
                              <ArrowUp className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={reordering || idx === visibleEpisodes.length - 1}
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
                          onClick={() => setModalState(buildEditEpisodeState(ep))}
                          className="min-h-[34px] px-3 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-white/10 text-xs text-zinc-200 inline-flex items-center gap-1.5"
                        >
                          <Edit2 className="w-3.5 h-3.5" />
                          <span>Edit</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeleteTarget(ep)}
                          aria-label={`Delete ${ep.title}`}
                          className="min-h-[34px] px-2.5 rounded-lg bg-zinc-900 hover:bg-rose-950/60 border border-white/10 text-rose-400"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {modalState && (
        <EpisodeFormModal
          initialState={modalState}
          dramas={dramas}
          campaigns={campaigns}
          onClose={() => setModalState(null)}
          onSaved={async (msg) => {
            await onReload();
            if (msg) setToastMsg(msg);
          }}
        />
      )}

      {deleteTarget && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div className="w-full max-w-md rounded-2xl bg-[#141418] border border-white/10 p-6 space-y-4">
            <h3 className="text-lg font-semibold text-white">Delete Episode?</h3>
            <p className="text-sm text-zinc-300 leading-relaxed">
              Are you sure you want to delete{' '}
              <span className="font-semibold text-white">
                Episode {deleteTarget.episodeNumber}: {deleteTarget.title}
              </span>
              ? This action cannot be undone.
            </p>
            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                disabled={deleting}
                onClick={() => setDeleteTarget(null)}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-zinc-900 border border-white/10 text-sm text-zinc-300"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={() => void handleConfirmDelete()}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white text-sm font-semibold"
              >
                {deleting ? 'Deleting...' : 'Delete Episode'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
