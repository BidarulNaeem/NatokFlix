import { useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  CheckCircle2,
  Clapperboard,
  Edit2,
  Eye,
  EyeOff,
  GripVertical,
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

export function DramaEpisodesManager({
  drama,
  allDramas,
  episodes,
  campaigns,
  onBack,
  onReload,
}: {
  drama: Drama;
  allDramas: Drama[];
  episodes: Episode[];
  campaigns: AdCampaign[];
  onBack: () => void;
  onReload: () => Promise<void>;
}) {
  const [modalState, setModalState] = useState<EpisodeFormState | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Episode | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [publishingId, setPublishingId] = useState<string | null>(null);
  const [reordering, setReordering] = useState(false);
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [dragOverId, setDragOverId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  const dramaEpisodes = useMemo(
    () =>
      episodes
        .filter((ep) => ep.dramaId === drama.id)
        .sort((a, b) => a.episodeNumber - b.episodeNumber),
    [episodes, drama.id],
  );

  const nextEpisodeNumber = useMemo(() => {
    if (dramaEpisodes.length === 0) return 1;
    const maxNum = dramaEpisodes.reduce((max, ep) => Math.max(max, ep.episodeNumber), 0);
    return maxNum + 1;
  }, [dramaEpisodes]);

  const applyReorder = async (reordered: Episode[]) => {
    if (reordering) return;
    setReordering(true);
    setErrorMsg(null);
    setToastMsg(null);
    try {
      await reorderEpisodesAdmin(reordered, drama.id);
      await onReload();
      setToastMsg('Episode order saved permanently to Firestore.');
    } catch (err) {
      setErrorMsg(formatReadableFirestoreError(err, 'Failed to reorder episodes.'));
    } finally {
      setReordering(false);
    }
  };

  const handleMove = async (index: number, direction: -1 | 1) => {
    const targetIdx = index + direction;
    if (targetIdx < 0 || targetIdx >= dramaEpisodes.length) return;
    const copy = [...dramaEpisodes];
    const [moved] = copy.splice(index, 1);
    copy.splice(targetIdx, 0, moved);
    await applyReorder(copy);
  };

  const handleDropOnRow = async (targetEpisodeId: string) => {
    setDragOverId(null);
    if (!draggedId || draggedId === targetEpisodeId) {
      setDraggedId(null);
      return;
    }
    const fromIdx = dramaEpisodes.findIndex((e) => e.id === draggedId);
    const toIdx = dramaEpisodes.findIndex((e) => e.id === targetEpisodeId);
    setDraggedId(null);
    if (fromIdx < 0 || toIdx < 0 || fromIdx === toIdx) return;

    const copy = [...dramaEpisodes];
    const [moved] = copy.splice(fromIdx, 1);
    copy.splice(toIdx, 0, moved);
    await applyReorder(copy);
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

  const dramaStatus = drama.status === 'Completed' ? 'Completed' : 'Ongoing';

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between gap-3">
        <button
          type="button"
          onClick={onBack}
          className="min-h-[38px] px-3.5 py-2 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-white/10 text-xs sm:text-sm text-zinc-200 inline-flex items-center gap-2 transition-colors"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Back to Dramas</span>
        </button>

        <button
          type="button"
          onClick={() => {
            setErrorMsg(null);
            setToastMsg(null);
            setModalState(
              buildNewEpisodeState(drama.id, nextEpisodeNumber, campaigns[0]?.id || ''),
            );
          }}
          className="min-h-[40px] px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-sm font-medium inline-flex items-center gap-2 transition-colors"
        >
          <Plus className="w-4 h-4" />
          <span>Add Episode</span>
        </button>
      </div>

      {/* Selected Drama Context Banner */}
      <div className="rounded-2xl bg-[#141418] border border-white/10 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-4 min-w-0">
          <img
            src={drama.posterUrl}
            alt={drama.title}
            referrerPolicy="no-referrer"
            className="w-14 h-20 rounded-lg object-cover bg-zinc-900 border border-white/10 shrink-0"
          />
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-lg sm:text-xl font-bold text-white truncate">
                {drama.title}
              </h2>
              <span
                className={`text-[11px] font-medium px-2 py-0.5 rounded-md border ${
                  dramaStatus === 'Completed'
                    ? 'border-sky-500/30 bg-sky-500/10 text-sky-300'
                    : 'border-amber-500/30 bg-amber-500/10 text-amber-300'
                }`}
              >
                {dramaStatus}
              </span>
              <span
                className={`text-[11px] font-medium px-2 py-0.5 rounded-md border ${
                  drama.isPublished
                    ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                    : 'border-zinc-700 bg-zinc-900 text-zinc-400'
                }`}
              >
                {drama.isPublished ? 'Published' : 'Draft'}
              </span>
            </div>
            {drama.titleBn && (
              <p className="text-xs text-zinc-400 truncate">{drama.titleBn}</p>
            )}
            <p className="text-xs text-zinc-400 tabular-nums">
              {drama.category} · {drama.releaseYear} · {dramaEpisodes.length}{' '}
              {dramaEpisodes.length === 1 ? 'Episode' : 'Episodes'}
            </p>
          </div>
        </div>
        <p className="text-xs text-zinc-400 shrink-0">
          Drag rows or use arrows to reorder episodes
        </p>
      </div>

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
        <p className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded-xl p-3">
          {errorMsg}
        </p>
      )}

      {dramaEpisodes.length === 0 ? (
        <div className="rounded-2xl bg-[#141418] border border-white/10 p-10 text-center space-y-3">
          <Clapperboard className="w-8 h-8 text-zinc-500 mx-auto" />
          <p className="text-sm text-zinc-300 font-medium">
            No episodes added to &ldquo;{drama.title}&rdquo; yet.
          </p>
          <p className="text-xs text-zinc-500">
            Click &ldquo;Add Episode&rdquo; above to add Episode 01 with a YouTube embed code.
          </p>
        </div>
      ) : (
        <div className="rounded-2xl bg-[#141418] border border-white/10 overflow-hidden divide-y divide-white/10">
          {dramaEpisodes.map((ep, idx) => {
            const sourceLabel = getEpisodeSourceDisplay(ep);
            const thumb = ep.thumbnailUrl || ep.dramaPosterUrl || drama.posterUrl;
            const isDragTarget = dragOverId === ep.id && draggedId !== ep.id;
            const toggling = publishingId === ep.id;

            return (
              <div
                key={ep.id}
                draggable={!reordering}
                onDragStart={() => setDraggedId(ep.id)}
                onDragOver={(e) => {
                  e.preventDefault();
                  if (dragOverId !== ep.id) setDragOverId(ep.id);
                }}
                onDragLeave={() => {
                  if (dragOverId === ep.id) setDragOverId(null);
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  void handleDropOnRow(ep.id);
                }}
                onDragEnd={() => {
                  setDraggedId(null);
                  setDragOverId(null);
                }}
                className={`p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 transition-colors ${
                  isDragTarget
                    ? 'bg-rose-600/15 border-l-2 border-l-rose-500'
                    : 'hover:bg-white/[0.02]'
                }`}
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span
                    title="Drag to reorder"
                    className="cursor-grab active:cursor-grabbing text-zinc-500 hover:text-zinc-300 shrink-0"
                  >
                    <GripVertical className="w-4 h-4" />
                  </span>

                  <div className="w-9 h-9 rounded-lg bg-zinc-900 border border-white/10 flex items-center justify-center font-mono-tabular text-xs font-semibold text-zinc-200 shrink-0">
                    {String(ep.episodeNumber).padStart(2, '0')}
                  </div>

                  <div className="w-16 h-10 rounded-md overflow-hidden bg-zinc-900 border border-white/10 shrink-0">
                    {thumb ? (
                      <img
                        src={thumb}
                        alt={ep.title}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center text-zinc-600">
                        <Clapperboard className="w-4 h-4" />
                      </div>
                    )}
                  </div>

                  <div className="min-w-0 space-y-0.5">
                    <p className="text-sm font-semibold text-white truncate">{ep.title}</p>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-400">
                      <span className="font-mono-tabular">{sourceLabel}</span>
                      {ep.durationSeconds > 0 && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono-tabular">
                            {formatDuration(ep.durationSeconds)}
                          </span>
                        </>
                      )}
                      <span aria-hidden="true">·</span>
                      {ep.isFree ? (
                        <span className="inline-flex items-center gap-1 text-emerald-400">
                          <Unlock className="w-3 h-3" />
                          Free
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-amber-400">
                          <Lock className="w-3 h-3" />
                          Locked
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 sm:justify-end shrink-0">
                  <button
                    type="button"
                    disabled={Boolean(publishingId)}
                    onClick={() => void handleTogglePublished(ep)}
                    className={`min-h-[34px] px-2.5 py-1 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 disabled:opacity-50 ${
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

                  <button
                    type="button"
                    disabled={reordering || idx === 0}
                    onClick={() => void handleMove(idx, -1)}
                    aria-label={`Move ${ep.title} up`}
                    className="min-h-[34px] px-2 rounded-lg bg-zinc-900 border border-white/10 text-zinc-300 disabled:opacity-30"
                  >
                    <ArrowUp className="w-3.5 h-3.5" />
                  </button>

                  <button
                    type="button"
                    disabled={reordering || idx === dramaEpisodes.length - 1}
                    onClick={() => void handleMove(idx, 1)}
                    aria-label={`Move ${ep.title} down`}
                    className="min-h-[34px] px-2 rounded-lg bg-zinc-900 border border-white/10 text-zinc-300 disabled:opacity-30"
                  >
                    <ArrowDown className="w-3.5 h-3.5" />
                  </button>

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
              </div>
            );
          })}
        </div>
      )}

      {modalState && (
        <EpisodeFormModal
          initialState={modalState}
          dramas={allDramas}
          campaigns={campaigns}
          lockDramaSelection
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
              </span>{' '}
              from <span className="text-zinc-200">{drama.title}</span>? This action cannot be
              undone.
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
