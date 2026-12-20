import { useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clapperboard,
  Edit2,
  Eye,
  EyeOff,
  Plus,
  Search,
  Star,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { formatReadableFirestoreError } from '../../lib/firebase';
import {
  deleteDramaAdmin,
  generateStableDocId,
  saveDramaAdmin,
  setDramaPublishedAdmin,
  uploadImageToStorage,
} from '../../lib/firestoreService';
import {
  formatViewCount,
  isSafeHttpOrAssetUrl,
  normalizeViewCount,
  SCHEMA_LIMITS,
  slugify,
  VIEW_COUNT_MAX,
} from '../../lib/validation';
import type { AdCampaign, Drama, DramaStatus, DubbingLanguage, Episode } from '../../types/drama';
import { DramaEpisodesManager } from './DramaEpisodesManager';

interface DramaFormState {
  id?: string;
  draftId: string;
  title: string;
  titleBn: string;
  slug: string;
  description: string;
  descriptionBn: string;
  category: string;
  dubbingLanguage: DubbingLanguage | '';
  posterUrl: string;
  coverUrl: string;
  releaseYear: number;
  releaseInfo: string;
  status: DramaStatus;
  totalEpisodes: number;
  viewCount: number;
  isTrending: boolean;
  isFeatured: boolean;
  isPublished: boolean;
}

const emptyDramaForm = (defaultCategory: string): DramaFormState => ({
  draftId: generateStableDocId('drama'),
  title: '',
  titleBn: '',
  slug: '',
  description: '',
  descriptionBn: '',
  category: defaultCategory,
  dubbingLanguage: 'bn',
  posterUrl: '/src/assets/images/drama_poster_monsoon_1797170531356.jpg',
  coverUrl: '/src/assets/images/hero_cinema_backdrop_1797170531642.jpg',
  releaseYear: new Date().getFullYear(),
  releaseInfo: '',
  status: 'Ongoing',
  totalEpisodes: 1,
  viewCount: 0,
  isTrending: false,
  isFeatured: false,
  isPublished: true,
});

function formatCreatedDate(ts: Drama['createdAt']): string {
  if (!ts) return '—';
  const date =
    ts instanceof Date
      ? ts
      : typeof (ts as { toDate?: () => Date }).toDate === 'function'
        ? (ts as { toDate: () => Date }).toDate()
        : null;
  if (!date || Number.isNaN(date.getTime())) return '—';
  return date.toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

export function AdminDramasPanel({
  dramas,
  episodes,
  campaigns,
  categories,
  adminUid,
  selectedDramaId,
  onSelectDramaId,
  onReload,
}: {
  dramas: Drama[];
  episodes: Episode[];
  campaigns: AdCampaign[];
  categories: string[];
  adminUid: string;
  selectedDramaId: string | null;
  onSelectDramaId: (dramaId: string | null) => void;
  onReload: () => Promise<void>;
}) {
  const [editing, setEditing] = useState<DramaFormState | null>(null);
  const [saving, setSaving] = useState(false);
  const [publishingId, setPublishingId] = useState<string | null>(null);
  const [uploadingField, setUploadingField] = useState<'poster' | 'cover' | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [panelErrorMsg, setPanelErrorMsg] = useState<string | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Drama | null>(null);
  const [deleting, setDeleting] = useState(false);

  const [searchText, setSearchText] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<string>('All');
  const [dubbingFilter, setDubbingFilter] = useState<'All' | DubbingLanguage | 'unset'>('All');
  const [statusFilter, setStatusFilter] = useState<'All' | DramaStatus>('All');
  const [publishFilter, setPublishFilter] = useState<'All' | 'Published' | 'Draft'>('All');

  const episodeCountByDrama = useMemo(() => {
    const map = new Map<string, number>();
    for (const ep of episodes) {
      map.set(ep.dramaId, (map.get(ep.dramaId) || 0) + 1);
    }
    return map;
  }, [episodes]);

  const selectedDrama = useMemo(
    () => (selectedDramaId ? dramas.find((d) => d.id === selectedDramaId) || null : null),
    [dramas, selectedDramaId],
  );

  const openEdit = (d: Drama) => {
    setErrorMsg(null);
    setPanelErrorMsg(null);
    setToastMsg(null);
    setEditing({
      id: d.id,
      draftId: d.id,
      title: d.title,
      titleBn: d.titleBn || '',
      slug: d.slug,
      description: d.description,
      descriptionBn: d.descriptionBn || '',
      category: d.category,
      dubbingLanguage: d.dubbingLanguage || '',
      posterUrl: d.posterUrl,
      coverUrl: d.coverUrl,
      releaseYear: d.releaseYear,
      releaseInfo: d.releaseInfo || '',
      status: d.status === 'Completed' ? 'Completed' : 'Ongoing',
      totalEpisodes: d.totalEpisodes,
      viewCount: normalizeViewCount(d.viewCount),
      isTrending: d.isTrending,
      isFeatured: d.isFeatured,
      isPublished: d.isPublished,
    });
  };

  const handleUpload = async (file: File | undefined, target: 'poster' | 'cover') => {
    if (!file || !editing) return;
    setUploadingField(target);
    setErrorMsg(null);
    try {
      const url = await uploadImageToStorage(file, target === 'poster' ? 'posters' : 'covers');
      setEditing((prev) =>
        prev
          ? {
              ...prev,
              [target === 'poster' ? 'posterUrl' : 'coverUrl']: url,
            }
          : null,
      );
    } catch (err) {
      setErrorMsg(
        formatReadableFirestoreError(
          err,
          'Image upload failed. Paste a permanent HTTPS image URL instead.',
        ),
      );
    } finally {
      setUploadingField(null);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing || saving) return;
    setErrorMsg(null);
    setPanelErrorMsg(null);
    setToastMsg(null);

    if (!editing.title.trim()) {
      setErrorMsg('Drama title is required.');
      return;
    }
    if (!editing.description.trim()) {
      setErrorMsg('Drama description is required.');
      return;
    }
    if (!isSafeHttpOrAssetUrl(editing.posterUrl) || !isSafeHttpOrAssetUrl(editing.coverUrl)) {
      setErrorMsg('Poster and Cover URLs must be valid https:// or /src/assets/ URLs.');
      return;
    }

    const isUpdate = Boolean(editing.id);
    const savedTitle = editing.title.trim();

    setSaving(true);
    try {
      await saveDramaAdmin(
        {
          id: editing.draftId,
          title: editing.title,
          titleBn: editing.titleBn,
          slug: slugify(editing.slug || editing.title),
          description: editing.description,
          descriptionBn: editing.descriptionBn,
          category: editing.category,
          dubbingLanguage: editing.dubbingLanguage || undefined,
          posterUrl: editing.posterUrl,
          coverUrl: editing.coverUrl,
          releaseYear: editing.releaseYear,
          releaseInfo: editing.releaseInfo,
          status: editing.status,
          totalEpisodes: editing.totalEpisodes,
          viewCount: normalizeViewCount(editing.viewCount),
          isTrending: editing.isTrending,
          isFeatured: editing.isFeatured,
          isPublished: editing.isPublished,
        },
        adminUid,
      );
      await onReload();
      setEditing(null);
      setToastMsg(
        isUpdate
          ? `Drama "${savedTitle}" updated and verified in Firestore.`
          : `Drama "${savedTitle}" saved permanently to Firestore.`,
      );
    } catch (err) {
      setErrorMsg(
        formatReadableFirestoreError(err, 'Failed to save drama to Firestore. Please retry.'),
      );
    } finally {
      setSaving(false);
    }
  };

  const handleTogglePublish = async (d: Drama) => {
    if (publishingId) return;
    setPublishingId(d.id);
    setPanelErrorMsg(null);
    setToastMsg(null);
    const nextPublished = !d.isPublished;
    try {
      await setDramaPublishedAdmin(d.id, nextPublished);
      await onReload();
      setToastMsg(
        nextPublished
          ? `"${d.title}" is now published and live in Firestore.`
          : `"${d.title}" moved to Draft in Firestore.`,
      );
    } catch (err) {
      setPanelErrorMsg(
        formatReadableFirestoreError(err, 'Failed to update drama publish status.'),
      );
    } finally {
      setPublishingId(null);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget || deleting) return;
    setDeleting(true);
    setPanelErrorMsg(null);
    setToastMsg(null);
    const deletedTitle = deleteTarget.title;
    try {
      await deleteDramaAdmin(deleteTarget.id);
      if (selectedDramaId === deleteTarget.id) {
        onSelectDramaId(null);
      }
      setDeleteTarget(null);
      await onReload();
      setToastMsg(`Drama "${deletedTitle}" and its episodes were deleted from Firestore.`);
    } catch (err) {
      setPanelErrorMsg(
        formatReadableFirestoreError(err, 'Failed to delete drama from Firestore.'),
      );
    } finally {
      setDeleting(false);
    }
  };

  const filteredDramas = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    return dramas.filter((d) => {
      if (categoryFilter !== 'All' && d.category !== categoryFilter) return false;
      if (dubbingFilter === 'unset' && d.dubbingLanguage) return false;
      if (dubbingFilter !== 'All' && dubbingFilter !== 'unset' && d.dubbingLanguage !== dubbingFilter) {
        return false;
      }
      const dStatus: DramaStatus = d.status === 'Completed' ? 'Completed' : 'Ongoing';
      if (statusFilter !== 'All' && dStatus !== statusFilter) return false;
      if (publishFilter === 'Published' && !d.isPublished) return false;
      if (publishFilter === 'Draft' && d.isPublished) return false;
      if (!q) return true;
      return (
        d.title.toLowerCase().includes(q) ||
        (d.titleBn || '').toLowerCase().includes(q) ||
        d.category.toLowerCase().includes(q)
      );
    });
  }, [dramas, searchText, categoryFilter, dubbingFilter, statusFilter, publishFilter]);

  if (selectedDrama) {
    return (
      <DramaEpisodesManager
        drama={selectedDrama}
        allDramas={dramas}
        episodes={episodes}
        campaigns={campaigns}
        onBack={() => onSelectDramaId(null)}
        onReload={onReload}
      />
    );
  }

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

      {panelErrorMsg && (
        <div
          role="alert"
          className="rounded-xl bg-rose-500/10 border border-rose-500/30 p-3.5 text-xs text-rose-200 flex items-center justify-between gap-3"
        >
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
            <span>{panelErrorMsg}</span>
          </div>
          <button
            type="button"
            onClick={() => setPanelErrorMsg(null)}
            aria-label="Dismiss error"
            className="text-rose-300 hover:text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Search, Filters & Add Drama CTA */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5 flex-1">
          <div className="relative flex-1 min-w-[200px] sm:max-w-xs">
            <Search className="w-4 h-4 text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              placeholder="Search dramas..."
              className="w-full min-h-[40px] pl-10 pr-3.5 py-2 rounded-xl bg-[#141418] border border-white/10 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:ring-2 focus:ring-rose-500"
            />
          </div>

          <select
            aria-label="Filter by category"
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            className="min-h-[40px] px-3 py-2 rounded-xl bg-[#141418] border border-white/10 text-xs sm:text-sm text-zinc-200"
          >
            <option value="All">All Genres</option>
            {categories.map((cat) => (
              <option key={cat} value={cat}>
                {cat}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by dubbing language"
            value={dubbingFilter}
            onChange={(e) =>
              setDubbingFilter(e.target.value as 'All' | DubbingLanguage | 'unset')
            }
            className="min-h-[40px] px-3 py-2 rounded-xl bg-[#141418] border border-white/10 text-xs sm:text-sm text-zinc-200"
          >
            <option value="All">All Dubbing</option>
            <option value="en">English Dub</option>
            <option value="bn">বাংলা ডাব (Bengali)</option>
            <option value="hi">हिन्दी डब (Hindi)</option>
            <option value="unset">Not Tagged</option>
          </select>

          <select
            aria-label="Filter by series status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'All' | DramaStatus)}
            className="min-h-[40px] px-3 py-2 rounded-xl bg-[#141418] border border-white/10 text-xs sm:text-sm text-zinc-200"
          >
            <option value="All">All Statuses</option>
            <option value="Ongoing">Ongoing</option>
            <option value="Completed">Completed</option>
          </select>

          <select
            aria-label="Filter by publish state"
            value={publishFilter}
            onChange={(e) => setPublishFilter(e.target.value as 'All' | 'Published' | 'Draft')}
            className="min-h-[40px] px-3 py-2 rounded-xl bg-[#141418] border border-white/10 text-xs sm:text-sm text-zinc-200"
          >
            <option value="All">All Visibility</option>
            <option value="Published">Published</option>
            <option value="Draft">Draft</option>
          </select>
        </div>

        <button
          type="button"
          onClick={() => {
            setErrorMsg(null);
            setPanelErrorMsg(null);
            setEditing(emptyDramaForm(categories[0] || 'Drama'));
          }}
          className="min-h-[40px] px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-sm font-medium inline-flex items-center justify-center gap-2 shrink-0 transition-colors"
        >
          <Plus className="w-4 h-4" />
          <span>Add Drama</span>
        </button>
      </div>

      {filteredDramas.length === 0 ? (
        <div className="rounded-2xl bg-[#141418] border border-white/10 p-10 text-center text-sm text-zinc-400">
          No dramas match your filters. Click &ldquo;Add Drama&rdquo; to create a new series.
        </div>
      ) : (
        <div className="rounded-2xl bg-[#141418] border border-white/10 overflow-x-auto">
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="border-b border-white/10 text-xs text-zinc-400">
                <th className="py-3 px-4 font-medium">Drama</th>
                <th className="py-3 px-4 font-medium">Genre / Year</th>
                <th className="py-3 px-4 font-medium">Status</th>
                <th className="py-3 px-4 font-medium text-right">Episodes</th>
                <th className="py-3 px-4 font-medium text-right">Views</th>
                <th className="py-3 px-4 font-medium">Visibility</th>
                <th className="py-3 px-4 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/10">
              {filteredDramas.map((d) => {
                const epCount = episodeCountByDrama.get(d.id) || 0;
                const seriesStatus = d.status === 'Completed' ? 'Completed' : 'Ongoing';
                const toggling = publishingId === d.id;
                return (
                  <tr key={d.id} className="hover:bg-white/[0.02]">
                    <td className="py-3 px-4">
                      <div className="flex items-center gap-3 min-w-[220px]">
                        <img
                          src={d.posterUrl}
                          alt={d.title}
                          referrerPolicy="no-referrer"
                          className="w-10 h-14 rounded-md object-cover bg-zinc-900 shrink-0"
                        />
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <p className="font-medium text-white truncate max-w-[220px]">
                              {d.title}
                            </p>
                            {d.isFeatured && (
                              <Star
                                className="w-3.5 h-3.5 text-amber-400 fill-amber-400 shrink-0"
                                aria-label="Featured drama"
                              />
                            )}
                          </div>
                          {d.titleBn && (
                            <p className="text-xs text-zinc-400 truncate max-w-[220px]">
                              {d.titleBn}
                            </p>
                          )}
                          <p className="text-[11px] text-zinc-500">
                            Created {formatCreatedDate(d.createdAt)}
                          </p>
                        </div>
                      </div>
                    </td>
                    <td className="py-3 px-4 text-zinc-300 whitespace-nowrap">
                      <p>{d.category}</p>
                      <div className="flex items-center gap-1.5 mt-0.5">
                        <p className="text-xs text-zinc-500 font-mono-tabular">{d.releaseYear}</p>
                        {d.dubbingLanguage && (
                          <span className="px-1.5 py-0.5 rounded bg-rose-500/15 border border-rose-500/30 text-[10px] font-semibold text-rose-300">
                            {d.dubbingLanguage === 'bn'
                              ? 'বাংলা ডাব'
                              : d.dubbingLanguage === 'hi'
                                ? 'हिन्दी'
                                : 'EN DUB'}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <span
                        className={`inline-flex items-center text-xs font-medium px-2.5 py-1 rounded-lg border ${
                          seriesStatus === 'Completed'
                            ? 'border-sky-500/30 bg-sky-500/10 text-sky-300'
                            : 'border-amber-500/30 bg-amber-500/10 text-amber-300'
                        }`}
                      >
                        {seriesStatus}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-right font-mono-tabular text-zinc-200 whitespace-nowrap">
                      {epCount}
                    </td>
                    <td
                      className="py-3 px-4 text-right font-mono-tabular text-zinc-200 whitespace-nowrap"
                      title={`${normalizeViewCount(d.viewCount).toLocaleString()} views`}
                    >
                      {formatViewCount(d.viewCount)}
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <button
                        type="button"
                        disabled={Boolean(publishingId)}
                        onClick={() => void handleTogglePublish(d)}
                        className={`inline-flex items-center gap-1.5 text-xs font-medium px-2.5 py-1 rounded-lg border transition-colors disabled:opacity-50 ${
                          d.isPublished
                            ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                            : 'border-zinc-700 bg-zinc-900 text-zinc-400'
                        }`}
                      >
                        {toggling ? (
                          <span>Saving...</span>
                        ) : d.isPublished ? (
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
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => onSelectDramaId(d.id)}
                          className="min-h-[36px] px-3 py-1.5 rounded-lg bg-rose-600/15 hover:bg-rose-600/25 border border-rose-500/30 text-xs font-medium text-rose-300 inline-flex items-center gap-1.5 transition-colors"
                        >
                          <Clapperboard className="w-3.5 h-3.5" />
                          <span>Manage Episodes</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => openEdit(d)}
                          className="min-h-[36px] px-3 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-white/10 text-xs text-zinc-200 inline-flex items-center gap-1.5"
                        >
                          <Edit2 className="w-3.5 h-3.5" />
                          <span>Edit</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => setDeleteTarget(d)}
                          aria-label={`Delete ${d.title}`}
                          className="min-h-[36px] px-2.5 py-1.5 rounded-lg bg-zinc-900 hover:bg-rose-950/60 border border-white/10 text-xs text-rose-400 inline-flex items-center"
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

      {/* Add / Edit Drama Modal */}
      {editing && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto"
        >
          <form
            onSubmit={handleSave}
            className="w-full max-w-2xl bg-[#141418] border border-white/10 rounded-2xl p-6 space-y-4 my-8"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-semibold text-white">
                {editing.id ? 'Edit Drama' : 'Add Drama'}
              </h3>
              <button
                type="button"
                disabled={saving}
                onClick={() => setEditing(null)}
                aria-label="Close modal"
                className="p-2 rounded-lg text-zinc-400 hover:text-white hover:bg-white/5 disabled:opacity-40"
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
                <span>Drama Title (English) *</span>
                <input
                  required
                  maxLength={SCHEMA_LIMITS.TITLE_MAX}
                  value={editing.title}
                  onChange={(e) =>
                    setEditing({
                      ...editing,
                      title: e.target.value,
                      slug: editing.id ? editing.slug : slugify(e.target.value),
                    })
                  }
                  className="w-full min-h-[40px] px-3 py-2 rounded-xl bg-[#09090B] border border-white/10 text-sm text-white"
                />
              </label>

              <label className="block space-y-1.5 text-xs text-zinc-300">
                <span>Drama Title (Bengali)</span>
                <input
                  maxLength={SCHEMA_LIMITS.TITLE_MAX}
                  value={editing.titleBn}
                  onChange={(e) => setEditing({ ...editing, titleBn: e.target.value })}
                  className="w-full min-h-[40px] px-3 py-2 rounded-xl bg-[#09090B] border border-white/10 text-sm text-white"
                />
              </label>

              <label className="block space-y-1.5 text-xs text-zinc-300">
                <span>Genre / Category *</span>
                <select
                  value={editing.category}
                  onChange={(e) => setEditing({ ...editing, category: e.target.value })}
                  className="w-full min-h-[40px] px-3 py-2 rounded-xl bg-[#09090B] border border-white/10 text-sm text-white"
                >
                  {categories.map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block space-y-1.5 text-xs text-zinc-300">
                <span>Dubbing Language (ডাবিং ভাষা)</span>
                <select
                  value={editing.dubbingLanguage}
                  onChange={(e) =>
                    setEditing({
                      ...editing,
                      dubbingLanguage: e.target.value as DubbingLanguage | '',
                    })
                  }
                  className="w-full min-h-[40px] px-3 py-2 rounded-xl bg-[#09090B] border border-white/10 text-sm text-white"
                >
                  <option value="en">English Dub (ইংরেজি ডাব)</option>
                  <option value="bn">Bengali Dub (বাংলা ডাব)</option>
                  <option value="hi">Hindi Dub (হিন্দি ডাব)</option>
                  <option value="">Not specified</option>
                </select>
              </label>

              <label className="block space-y-1.5 text-xs text-zinc-300">
                <span>Status *</span>
                <select
                  value={editing.status}
                  onChange={(e) =>
                    setEditing({ ...editing, status: e.target.value as DramaStatus })
                  }
                  className="w-full min-h-[40px] px-3 py-2 rounded-xl bg-[#09090B] border border-white/10 text-sm text-white"
                >
                  <option value="Ongoing">Ongoing</option>
                  <option value="Completed">Completed</option>
                </select>
              </label>

              <label className="block space-y-1.5 text-xs text-zinc-300">
                <span>Release Year</span>
                <input
                  type="number"
                  min={1980}
                  max={2100}
                  value={editing.releaseYear}
                  onChange={(e) =>
                    setEditing({ ...editing, releaseYear: Number(e.target.value) || 2026 })
                  }
                  className="w-full min-h-[40px] px-3 py-2 rounded-xl bg-[#09090B] border border-white/10 text-sm text-white font-mono-tabular"
                />
              </label>

              <label className="block space-y-1.5 text-xs text-zinc-300">
                <span>Slug *</span>
                <input
                  required
                  maxLength={SCHEMA_LIMITS.SLUG_MAX}
                  value={editing.slug}
                  onChange={(e) => setEditing({ ...editing, slug: slugify(e.target.value) })}
                  className="w-full min-h-[40px] px-3 py-2 rounded-xl bg-[#09090B] border border-white/10 text-sm text-white font-mono-tabular"
                />
              </label>

              <label className="block space-y-1.5 text-xs text-zinc-300">
                <span>Planned / Total Episodes</span>
                <input
                  type="number"
                  min={0}
                  max={1000}
                  value={editing.totalEpisodes}
                  onChange={(e) =>
                    setEditing({ ...editing, totalEpisodes: Number(e.target.value) || 0 })
                  }
                  className="w-full min-h-[40px] px-3 py-2 rounded-xl bg-[#09090B] border border-white/10 text-sm text-white font-mono-tabular"
                />
              </label>

              <label className="block space-y-1.5 text-xs text-zinc-300">
                <span>Release Info (Optional)</span>
                <input
                  maxLength={120}
                  placeholder="e.g., Season 1 · 4K Master"
                  value={editing.releaseInfo}
                  onChange={(e) => setEditing({ ...editing, releaseInfo: e.target.value })}
                  className="w-full min-h-[40px] px-3 py-2 rounded-xl bg-[#09090B] border border-white/10 text-sm text-white"
                />
              </label>

              <label className="block space-y-1.5 text-xs text-zinc-300 sm:col-span-2">
                <div className="flex items-center justify-between gap-2">
                  <span>Display Views (Custom View Count)</span>
                  <span className="text-[11px] text-rose-300 font-mono-tabular">
                    Shows as: {formatViewCount(editing.viewCount)} views
                  </span>
                </div>
                <input
                  type="number"
                  min={0}
                  max={VIEW_COUNT_MAX}
                  step={1}
                  placeholder="e.g., 125000"
                  value={editing.viewCount}
                  onChange={(e) =>
                    setEditing({
                      ...editing,
                      viewCount: normalizeViewCount(e.target.value),
                    })
                  }
                  className="w-full min-h-[40px] px-3 py-2 rounded-xl bg-[#09090B] border border-white/10 text-sm text-white font-mono-tabular"
                />
                <span className="block text-[11px] text-zinc-500">
                  Enter any number (0 – 1,000,000,000) to display as the drama&apos;s view count across the site.
                </span>
              </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <label className="block space-y-1.5 text-xs text-zinc-300">
                <span>Description (English) *</span>
                <textarea
                  required
                  rows={3}
                  maxLength={SCHEMA_LIMITS.DESCRIPTION_MAX}
                  value={editing.description}
                  onChange={(e) => setEditing({ ...editing, description: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl bg-[#09090B] border border-white/10 text-sm text-white"
                />
              </label>

              <label className="block space-y-1.5 text-xs text-zinc-300">
                <span>Description (Bengali)</span>
                <textarea
                  rows={3}
                  maxLength={SCHEMA_LIMITS.DESCRIPTION_MAX}
                  value={editing.descriptionBn}
                  onChange={(e) => setEditing({ ...editing, descriptionBn: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl bg-[#09090B] border border-white/10 text-sm text-white"
                />
              </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-2">
                <label className="block text-xs text-zinc-300">Drama Poster Image URL (3:4) *</label>
                <input
                  required
                  maxLength={SCHEMA_LIMITS.URL_MAX}
                  value={editing.posterUrl}
                  onChange={(e) => setEditing({ ...editing, posterUrl: e.target.value })}
                  className="w-full min-h-[40px] px-3 py-2 rounded-xl bg-[#09090B] border border-white/10 text-xs text-white"
                />
                <label className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-white/10 text-xs text-zinc-200 cursor-pointer">
                  <Upload className="w-3.5 h-3.5" />
                  <span>
                    {uploadingField === 'poster' ? 'Uploading...' : 'Upload Poster'}
                  </span>
                  <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => void handleUpload(e.target.files?.[0], 'poster')}
                  />
                </label>
              </div>

              <div className="space-y-2">
                <label className="block text-xs text-zinc-300">Cover Image URL (16:9) *</label>
                <input
                  required
                  maxLength={SCHEMA_LIMITS.URL_MAX}
                  value={editing.coverUrl}
                  onChange={(e) => setEditing({ ...editing, coverUrl: e.target.value })}
                  className="w-full min-h-[40px] px-3 py-2 rounded-xl bg-[#09090B] border border-white/10 text-xs text-white"
                />
                <label className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-white/10 text-xs text-zinc-200 cursor-pointer">
                  <Upload className="w-3.5 h-3.5" />
                  <span>
                    {uploadingField === 'cover' ? 'Uploading...' : 'Upload Cover'}
                  </span>
                  <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => void handleUpload(e.target.files?.[0], 'cover')}
                  />
                </label>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-5 pt-2 text-sm text-zinc-200">
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={editing.isPublished}
                  onChange={(e) => setEditing({ ...editing, isPublished: e.target.checked })}
                  className="rounded border-zinc-700 bg-zinc-900 text-rose-600"
                />
                <span>Published</span>
              </label>

              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={editing.isTrending}
                  onChange={(e) => setEditing({ ...editing, isTrending: e.target.checked })}
                  className="rounded border-zinc-700 bg-zinc-900 text-rose-600"
                />
                <span>Trending</span>
              </label>

              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={editing.isFeatured}
                  onChange={(e) => setEditing({ ...editing, isFeatured: e.target.checked })}
                  className="rounded border-zinc-700 bg-zinc-900 text-rose-600"
                />
                <span>Featured</span>
              </label>
            </div>

            <div className="flex items-center justify-end gap-3 pt-4 border-t border-white/10">
              <button
                type="button"
                disabled={saving}
                onClick={() => setEditing(null)}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-zinc-900 border border-white/10 text-sm text-zinc-300 disabled:opacity-40"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="min-h-[40px] px-5 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white text-sm font-semibold"
              >
                {saving ? 'Saving to Firestore...' : 'Save Drama'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Delete Drama Confirmation Dialog */}
      {deleteTarget && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div className="w-full max-w-md rounded-2xl bg-[#141418] border border-white/10 p-6 space-y-4">
            <h3 className="text-lg font-semibold text-white">Delete Drama?</h3>
            <p className="text-sm text-zinc-300 leading-relaxed">
              Are you sure you want to delete{' '}
              <span className="font-semibold text-white">{deleteTarget.title}</span>? This will also
              remove{' '}
              <span className="font-semibold text-rose-300">
                {episodeCountByDrama.get(deleteTarget.id) || 0} associated episode(s)
              </span>
              . This action cannot be undone.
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
                {deleting ? 'Deleting...' : 'Delete Drama'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
