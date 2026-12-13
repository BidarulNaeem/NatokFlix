import { useState } from 'react';
import { Edit2, Eye, EyeOff, Plus, Trash2, Upload, X } from 'lucide-react';
import {
  deleteDramaAdmin,
  saveDramaAdmin,
  uploadImageToStorage,
} from '../../lib/firestoreService';
import { isSafeHttpOrAssetUrl, SCHEMA_LIMITS, slugify } from '../../lib/validation';
import type { Drama } from '../../types/drama';

interface DramaFormState {
  id?: string;
  title: string;
  titleBn: string;
  slug: string;
  description: string;
  descriptionBn: string;
  category: string;
  posterUrl: string;
  coverUrl: string;
  releaseYear: number;
  releaseInfo: string;
  totalEpisodes: number;
  isTrending: boolean;
  isFeatured: boolean;
  isPublished: boolean;
}

const emptyDramaForm = (defaultCategory: string): DramaFormState => ({
  title: '',
  titleBn: '',
  slug: '',
  description: '',
  descriptionBn: '',
  category: defaultCategory,
  posterUrl: '/src/assets/images/drama_poster_monsoon_1797170531356.jpg',
  coverUrl: '/src/assets/images/hero_cinema_backdrop_1797170531642.jpg',
  releaseYear: new Date().getFullYear(),
  releaseInfo: '',
  totalEpisodes: 1,
  isTrending: false,
  isFeatured: false,
  isPublished: true,
});

export function AdminDramasPanel({
  dramas,
  categories,
  adminUid,
  onReload,
}: {
  dramas: Drama[];
  categories: string[];
  adminUid: string;
  onReload: () => Promise<void>;
}) {
  const [editing, setEditing] = useState<DramaFormState | null>(null);
  const [saving, setSaving] = useState(false);
  const [uploadingField, setUploadingField] = useState<'poster' | 'cover' | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [searchText, setSearchText] = useState('');

  const openEdit = (d: Drama) => {
    setErrorMsg(null);
    setEditing({
      id: d.id,
      title: d.title,
      titleBn: d.titleBn || '',
      slug: d.slug,
      description: d.description,
      descriptionBn: d.descriptionBn || '',
      category: d.category,
      posterUrl: d.posterUrl,
      coverUrl: d.coverUrl,
      releaseYear: d.releaseYear,
      releaseInfo: d.releaseInfo || '',
      totalEpisodes: d.totalEpisodes,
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
        err instanceof Error
          ? err.message
          : 'Image upload failed. Use PNG, JPEG, or WebP (max 5 MB) or paste an HTTPS image URL.',
      );
    } finally {
      setUploadingField(null);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    setErrorMsg(null);

    if (!editing.title.trim()) {
      setErrorMsg('Drama title is required.');
      return;
    }
    if (!editing.description.trim()) {
      setErrorMsg('Drama description is required.');
      return;
    }
    if (!isSafeHttpOrAssetUrl(editing.posterUrl) || !isSafeHttpOrAssetUrl(editing.coverUrl)) {
      setErrorMsg('Poster and Cover URLs must be valid https://, /uploads/, or /src/assets/ URLs.');
      return;
    }

    setSaving(true);
    try {
      await saveDramaAdmin(
        {
          id: editing.id,
          title: editing.title,
          titleBn: editing.titleBn,
          slug: slugify(editing.slug || editing.title),
          description: editing.description,
          descriptionBn: editing.descriptionBn,
          category: editing.category,
          posterUrl: editing.posterUrl,
          coverUrl: editing.coverUrl,
          releaseYear: editing.releaseYear,
          releaseInfo: editing.releaseInfo,
          totalEpisodes: editing.totalEpisodes,
          isTrending: editing.isTrending,
          isFeatured: editing.isFeatured,
          isPublished: editing.isPublished,
        },
        adminUid,
      );
      setEditing(null);
      await onReload();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save drama.');
    } finally {
      setSaving(false);
    }
  };

  const handleTogglePublish = async (d: Drama) => {
    await saveDramaAdmin(
      {
        ...d,
        id: d.id,
        isPublished: !d.isPublished,
      },
      adminUid,
    );
    await onReload();
  };

  const handleDelete = async (dramaId: string) => {
    await deleteDramaAdmin(dramaId);
    setConfirmDeleteId(null);
    await onReload();
  };

  const filteredDramas = dramas.filter((d) => {
    const q = searchText.trim().toLowerCase();
    if (!q) return true;
    return (
      d.title.toLowerCase().includes(q) ||
      (d.titleBn || '').toLowerCase().includes(q) ||
      d.category.toLowerCase().includes(q)
    );
  });

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <input
          type="search"
          value={searchText}
          onChange={(e) => setSearchText(e.target.value)}
          placeholder="Filter dramas..."
          className="w-full sm:w-72 min-h-[40px] px-3.5 py-2 rounded-xl bg-[#141418] border border-white/10 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:ring-2 focus:ring-rose-500"
        />
        <button
          type="button"
          onClick={() => {
            setErrorMsg(null);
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
          No dramas found. Click &ldquo;Add Drama&rdquo; to create your first series.
        </div>
      ) : (
        <div className="rounded-2xl bg-[#141418] border border-white/10 overflow-x-auto">
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="border-b border-white/10 text-xs text-zinc-400">
                <th className="py-3 px-4 font-medium">Drama</th>
                <th className="py-3 px-4 font-medium">Category</th>
                <th className="py-3 px-4 font-medium text-right">Episodes</th>
                <th className="py-3 px-4 font-medium">Status</th>
                <th className="py-3 px-4 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/10">
              {filteredDramas.map((d) => (
                <tr key={d.id} className="hover:bg-white/[0.02]">
                  <td className="py-3 px-4">
                    <div className="flex items-center gap-3 min-w-[200px]">
                      <img
                        src={d.posterUrl}
                        alt={d.title}
                        referrerPolicy="no-referrer"
                        className="w-10 h-13 rounded-md object-cover bg-zinc-900 shrink-0"
                      />
                      <div className="min-w-0">
                        <p className="font-medium text-white truncate max-w-[240px]">{d.title}</p>
                        {d.titleBn && (
                          <p className="text-xs text-zinc-400 truncate max-w-[240px]">
                            {d.titleBn}
                          </p>
                        )}
                      </div>
                    </div>
                  </td>
                  <td className="py-3 px-4 text-zinc-300 whitespace-nowrap">{d.category}</td>
                  <td className="py-3 px-4 text-right font-mono-tabular text-zinc-300">
                    {d.totalEpisodes}
                  </td>
                  <td className="py-3 px-4 whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => void handleTogglePublish(d)}
                      className={`inline-flex items-center gap-1.5 text-xs font-medium px-2.5 py-1 rounded-lg border transition-colors ${
                        d.isPublished
                          ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                          : 'border-zinc-700 bg-zinc-900 text-zinc-400'
                      }`}
                    >
                      {d.isPublished ? (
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
                        onClick={() => openEdit(d)}
                        className="min-h-[36px] px-3 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-white/10 text-xs text-zinc-200 inline-flex items-center gap-1.5"
                      >
                        <Edit2 className="w-3.5 h-3.5" />
                        <span>Edit</span>
                      </button>

                      {confirmDeleteId === d.id ? (
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => void handleDelete(d.id)}
                            className="min-h-[36px] px-2.5 py-1.5 rounded-lg bg-rose-600 text-white text-xs font-medium"
                          >
                            Confirm
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="min-h-[36px] px-2.5 py-1.5 rounded-lg bg-zinc-800 text-zinc-300 text-xs"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(d.id)}
                          aria-label={`Delete ${d.title}`}
                          className="min-h-[36px] px-2.5 py-1.5 rounded-lg bg-zinc-900 hover:bg-rose-950/60 border border-white/10 text-xs text-rose-400 inline-flex items-center"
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
            className="w-full max-w-2xl bg-[#141418] border border-white/10 rounded-2xl p-6 space-y-4 my-8"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-semibold text-white">
                {editing.id ? 'Edit Drama' : 'Add Drama'}
              </h3>
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="p-2 rounded-lg text-zinc-400 hover:text-white hover:bg-white/5"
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
                <span>Title (English) *</span>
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
                <span>Title (Bengali)</span>
                <input
                  maxLength={SCHEMA_LIMITS.TITLE_MAX}
                  value={editing.titleBn}
                  onChange={(e) => setEditing({ ...editing, titleBn: e.target.value })}
                  className="w-full min-h-[40px] px-3 py-2 rounded-xl bg-[#09090B] border border-white/10 text-sm text-white"
                />
              </label>

              <label className="block space-y-1.5 text-xs text-zinc-300">
                <span>Category *</span>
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
            </div>

            <label className="block space-y-1.5 text-xs text-zinc-300">
              <span>Release Info (Optional, e.g. Season 1 · 4K)</span>
              <input
                maxLength={120}
                value={editing.releaseInfo}
                onChange={(e) => setEditing({ ...editing, releaseInfo: e.target.value })}
                className="w-full min-h-[40px] px-3 py-2 rounded-xl bg-[#09090B] border border-white/10 text-sm text-white"
              />
            </label>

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

            {/* Poster & Cover Upload + URL */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-2">
                <label className="block text-xs text-zinc-300">Poster Image URL (3:4) *</label>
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
                    {uploadingField === 'poster' ? 'Uploading...' : 'Upload Poster to Storage'}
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
                <label className="block text-xs text-zinc-300">Cover Backdrop URL (16:9) *</label>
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
                    {uploadingField === 'cover' ? 'Uploading...' : 'Upload Cover to Storage'}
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
                {saving ? 'Saving...' : 'Save Drama'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
