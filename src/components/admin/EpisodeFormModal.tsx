import { useEffect, useState } from 'react';
import { CheckCircle2, Info, Upload, X } from 'lucide-react';
import {
  fetchAllowedEmbedDomainsAdmin,
  saveEpisodeAdmin,
  uploadImageToStorage,
} from '../../lib/firestoreService';
import {
  DEFAULT_ALLOWED_EMBED_DOMAINS,
  formatIframeFromEmbedUrl,
  isSafeHttpOrAssetUrl,
  parseAndValidateIframeEmbed,
  resolveEpisodeEmbed,
  SCHEMA_LIMITS,
} from '../../lib/validation';
import type { AdCampaign, Drama, Episode } from '../../types/drama';

export interface EpisodeFormState {
  id?: string;
  dramaId: string;
  episodeNumber: number;
  title: string;
  titleBn: string;
  description: string;
  thumbnailUrl: string;
  embedCode: string;
  durationSeconds: number;
  isFree: boolean;
  isPublished: boolean;
  adCampaignId: string;
}

export function buildNewEpisodeState(
  dramaId: string,
  nextEpisodeNumber: number,
  defaultCampaignId = '',
): EpisodeFormState {
  return {
    dramaId,
    episodeNumber: nextEpisodeNumber,
    title: '',
    titleBn: '',
    description: '',
    thumbnailUrl: '',
    embedCode: '',
    durationSeconds: 600,
    isFree: nextEpisodeNumber === 1,
    isPublished: true,
    adCampaignId: defaultCampaignId,
  };
}

export function buildEditEpisodeState(ep: Episode): EpisodeFormState {
  const resolved = resolveEpisodeEmbed(ep);
  const initialEmbedCode = resolved ? formatIframeFromEmbedUrl(resolved.embedUrl) : '';
  return {
    id: ep.id,
    dramaId: ep.dramaId,
    episodeNumber: ep.episodeNumber,
    title: ep.title,
    titleBn: ep.titleBn || '',
    description: ep.description || '',
    thumbnailUrl: ep.thumbnailUrl || '',
    embedCode: initialEmbedCode,
    durationSeconds: ep.durationSeconds,
    isFree: ep.isFree,
    isPublished: ep.isPublished,
    adCampaignId: ep.adCampaignId || '',
  };
}

export function EpisodeFormModal({
  initialState,
  dramas,
  campaigns,
  lockDramaSelection = false,
  onClose,
  onSaved,
}: {
  initialState: EpisodeFormState;
  dramas: Drama[];
  campaigns: AdCampaign[];
  lockDramaSelection?: boolean;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const [form, setForm] = useState<EpisodeFormState>(initialState);
  const [saving, setSaving] = useState(false);
  const [uploadingThumb, setUploadingThumb] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [allowedDomains, setAllowedDomains] = useState<string[]>(DEFAULT_ALLOWED_EMBED_DOMAINS);
  const [showProviders, setShowProviders] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void fetchAllowedEmbedDomainsAdmin()
      .then((domains) => {
        if (!cancelled && domains.length > 0) {
          setAllowedDomains(domains);
        }
      })
      .catch(() => {
        // Keep built-in defaults if config fetch fails
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const parentDrama = dramas.find((d) => d.id === form.dramaId);
  const embedValidation = form.embedCode.trim()
    ? parseAndValidateIframeEmbed(form.embedCode, allowedDomains)
    : null;

  const handleUploadThumbnail = async (file: File | undefined) => {
    if (!file) return;
    setUploadingThumb(true);
    setErrorMsg(null);
    try {
      const url = await uploadImageToStorage(file, 'posters');
      setForm((prev) => ({ ...prev, thumbnailUrl: url }));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Thumbnail upload failed.');
    } finally {
      setUploadingThumb(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (!parentDrama) {
      setErrorMsg('Please select a valid parent drama.');
      return;
    }

    if (!form.title.trim()) {
      setErrorMsg('Episode title is required.');
      return;
    }

    if (form.thumbnailUrl.trim() && !isSafeHttpOrAssetUrl(form.thumbnailUrl)) {
      setErrorMsg(
        'Episode thumbnail URL must be a valid https://, /uploads/, or /src/assets/ image URL.',
      );
      return;
    }

    const parsedEmbed = parseAndValidateIframeEmbed(form.embedCode, allowedDomains);
    if (parsedEmbed.ok === false) {
      setErrorMsg(parsedEmbed.error);
      return;
    }

    setSaving(true);
    try {
      await saveEpisodeAdmin({
        id: form.id,
        dramaId: parentDrama.id,
        dramaTitle: parentDrama.title,
        dramaPosterUrl: parentDrama.posterUrl,
        thumbnailUrl: form.thumbnailUrl.trim(),
        episodeNumber: form.episodeNumber,
        title: form.title,
        titleBn: form.titleBn,
        description: form.description,
        embedCode: form.embedCode.trim(),
        embedUrl: parsedEmbed.embedUrl,
        embedProvider: parsedEmbed.embedProvider,
        youtubeUrl: '',
        durationSeconds: form.durationSeconds,
        isFree: form.isFree,
        isPublished: form.isPublished,
        adCampaignId: form.isFree ? '' : form.adCampaignId,
      });
      await onSaved();
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save episode.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto"
    >
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-2xl bg-[#141418] border border-white/10 rounded-2xl p-6 space-y-4 my-8"
      >
        <div className="flex items-center justify-between gap-3">
          <div>
            <h3 className="text-lg font-semibold text-white">
              {form.id ? 'Edit Episode' : 'Add Episode'}
            </h3>
            {parentDrama && (
              <p className="text-xs text-zinc-400 mt-0.5">
                Drama: <span className="text-zinc-200 font-medium">{parentDrama.title}</span>
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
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
            <span>Drama *</span>
            {lockDramaSelection && parentDrama ? (
              <div className="w-full min-h-[40px] px-3 py-2 rounded-xl bg-[#09090B] border border-white/10 text-sm text-zinc-300 flex items-center">
                {parentDrama.title}
              </div>
            ) : (
              <select
                value={form.dramaId}
                onChange={(e) => setForm({ ...form, dramaId: e.target.value })}
                className="w-full min-h-[40px] px-3 py-2 rounded-xl bg-[#09090B] border border-white/10 text-sm text-white"
              >
                {dramas.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.title}
                  </option>
                ))}
              </select>
            )}
          </label>

          <label className="block space-y-1.5 text-xs text-zinc-300">
            <span>Episode Number *</span>
            <input
              type="number"
              required
              min={1}
              max={1000}
              value={form.episodeNumber}
              onChange={(e) =>
                setForm({ ...form, episodeNumber: Number(e.target.value) || 1 })
              }
              className="w-full min-h-[40px] px-3 py-2 rounded-xl bg-[#09090B] border border-white/10 text-sm text-white font-mono-tabular"
            />
          </label>

          <label className="block space-y-1.5 text-xs text-zinc-300">
            <span>Episode Title (English) *</span>
            <input
              required
              maxLength={SCHEMA_LIMITS.EPISODE_TITLE_MAX}
              placeholder="e.g., The Unmailed Envelope"
              value={form.title}
              onChange={(e) => setForm({ ...form, title: e.target.value })}
              className="w-full min-h-[40px] px-3 py-2 rounded-xl bg-[#09090B] border border-white/10 text-sm text-white"
            />
          </label>

          <label className="block space-y-1.5 text-xs text-zinc-300">
            <span>Episode Title (Bengali)</span>
            <input
              maxLength={SCHEMA_LIMITS.EPISODE_TITLE_MAX}
              placeholder="ঐচ্ছিক বাংলা শিরোনাম"
              value={form.titleBn}
              onChange={(e) => setForm({ ...form, titleBn: e.target.value })}
              className="w-full min-h-[40px] px-3 py-2 rounded-xl bg-[#09090B] border border-white/10 text-sm text-white"
            />
          </label>
        </div>

        {/* Video Embed Code Input */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <label htmlFor="episode-embed-code" className="text-xs text-zinc-300 font-medium">
              Video Embed Code (&lt;iframe&gt;) *
            </label>
            <button
              type="button"
              onClick={() => setShowProviders((p) => !p)}
              className="text-[11px] text-zinc-400 hover:text-zinc-200 inline-flex items-center gap-1"
            >
              <Info className="w-3.5 h-3.5" />
              <span>{showProviders ? 'Hide trusted hosts' : 'View trusted embed hosts'}</span>
            </button>
          </div>

          <textarea
            id="episode-embed-code"
            required
            rows={3}
            maxLength={SCHEMA_LIMITS.EMBED_CODE_MAX}
            placeholder='<iframe src="https://www.youtube-nocookie.com/embed/VIDEO_ID" allowfullscreen></iframe>'
            value={form.embedCode}
            onChange={(e) => setForm({ ...form, embedCode: e.target.value })}
            className="w-full px-3 py-2 rounded-xl bg-[#09090B] border border-white/10 text-xs sm:text-sm text-white font-mono-tabular leading-relaxed"
          />

          {embedValidation && (
            <div
              className={`text-xs rounded-lg px-3 py-2 border ${
                embedValidation.ok
                  ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                  : 'border-amber-500/30 bg-amber-500/10 text-amber-300'
              }`}
            >
              {embedValidation.ok ? (
                <div className="flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span className="truncate">
                    Sanitized provider: <strong>{embedValidation.embedProvider}</strong> ·{' '}
                    <span className="font-mono-tabular">{embedValidation.embedUrl}</span>
                  </span>
                </div>
              ) : (
                <span>{embedValidation.error}</span>
              )}
            </div>
          )}

          {showProviders && (
            <div className="rounded-xl bg-[#09090B] border border-white/10 p-3 text-[11px] text-zinc-400 space-y-1">
              <p className="text-zinc-300 font-medium">
                Trusted HTTPS embed providers (configurable via EMBED_ALLOWED_DOMAINS):
              </p>
              <p className="font-mono-tabular leading-relaxed break-words">
                {allowedDomains.join(', ')}
              </p>
            </div>
          )}
        </div>

        {/* Optional Thumbnail URL + Upload */}
        <div className="space-y-1.5">
          <label className="block text-xs text-zinc-300">
            Episode Thumbnail URL (Optional)
          </label>
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              maxLength={SCHEMA_LIMITS.URL_MAX}
              placeholder="https://... (defaults to drama poster if left blank)"
              value={form.thumbnailUrl}
              onChange={(e) => setForm({ ...form, thumbnailUrl: e.target.value })}
              className="flex-1 min-h-[40px] px-3 py-2 rounded-xl bg-[#09090B] border border-white/10 text-xs text-white"
            />
            <label className="min-h-[40px] px-3.5 py-2 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-white/10 text-xs text-zinc-200 inline-flex items-center justify-center gap-2 cursor-pointer shrink-0">
              <Upload className="w-3.5 h-3.5" />
              <span>{uploadingThumb ? 'Uploading...' : 'Upload Image'}</span>
              <input
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => void handleUploadThumbnail(e.target.files?.[0])}
              />
            </label>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <label className="block space-y-1.5 text-xs text-zinc-300">
            <span>Duration (Seconds)</span>
            <input
              type="number"
              min={0}
              max={86400}
              value={form.durationSeconds}
              onChange={(e) =>
                setForm({ ...form, durationSeconds: Number(e.target.value) || 0 })
              }
              className="w-full min-h-[40px] px-3 py-2 rounded-xl bg-[#09090B] border border-white/10 text-sm text-white font-mono-tabular"
            />
          </label>

          {!form.isFree && (
            <label className="block space-y-1.5 text-xs text-zinc-300">
              <span>Rewarded Ad Campaign</span>
              <select
                value={form.adCampaignId}
                onChange={(e) => setForm({ ...form, adCampaignId: e.target.value })}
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
          <span>Episode Description (Optional)</span>
          <textarea
            rows={2}
            maxLength={SCHEMA_LIMITS.EPISODE_DESC_MAX}
            value={form.description}
            onChange={(e) => setForm({ ...form, description: e.target.value })}
            className="w-full px-3 py-2 rounded-xl bg-[#09090B] border border-white/10 text-sm text-white"
          />
        </label>

        <div className="flex flex-wrap items-center gap-6 pt-1 text-sm text-zinc-200">
          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={form.isFree}
              onChange={(e) => setForm({ ...form, isFree: e.target.checked })}
              className="rounded border-zinc-700 bg-zinc-900 text-rose-600"
            />
            <span>Free Episode (No Ad Required)</span>
          </label>

          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={form.isPublished}
              onChange={(e) => setForm({ ...form, isPublished: e.target.checked })}
              className="rounded border-zinc-700 bg-zinc-900 text-rose-600"
            />
            <span>Published</span>
          </label>
        </div>

        <div className="flex items-center justify-end gap-3 pt-4 border-t border-white/10">
          <button
            type="button"
            onClick={onClose}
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
  );
}
