import { useEffect, useRef, useState } from 'react';
import { CheckCircle2, Code2, Info, Link2, Lock, Upload, X } from 'lucide-react';
import { formatReadableFirestoreError } from '../../lib/firebase';
import {
  generateStableDocId,
  resolveOdyseeMetadataPublic,
  saveEpisodeAdmin,
  uploadImageToStorage,
} from '../../lib/firestoreService';
import {
  extractOdyseeEmbedUrl,
  formatIframeFromEmbedUrl,
  isSafeExternalHttpUrl,
  isSafeHttpOrAssetUrl,
  parseAndValidateOdyseeEmbed,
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
  odyseeEmbedCode: string;
  legacyBloggerPostUrl?: string;
  legacyEmbedUrl?: string;
  legacyEmbedProvider?: string;
  legacyYoutubeUrl?: string;
  durationSeconds: number;
  isFree: boolean;
  isPublished: boolean;
  adDirectLink: string;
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
    odyseeEmbedCode: '',
    legacyBloggerPostUrl: '',
    legacyEmbedUrl: '',
    legacyEmbedProvider: '',
    legacyYoutubeUrl: '',
    durationSeconds: 600,
    isFree: nextEpisodeNumber === 1,
    isPublished: true,
    adDirectLink: '',
    adCampaignId: defaultCampaignId,
  };
}

export function buildEditEpisodeState(ep: Episode): EpisodeFormState {
  const resolved = resolveEpisodeEmbed(ep);
  const isOdysee = Boolean(resolved && extractOdyseeEmbedUrl(resolved.embedUrl));
  const initialOdyseeCode = isOdysee && resolved ? formatIframeFromEmbedUrl(resolved.embedUrl) : '';

  return {
    id: ep.id,
    dramaId: ep.dramaId,
    episodeNumber: ep.episodeNumber,
    title: ep.title,
    titleBn: ep.titleBn || '',
    description: ep.description || '',
    thumbnailUrl: ep.thumbnailUrl || '',
    odyseeEmbedCode: initialOdyseeCode,
    legacyBloggerPostUrl: !isOdysee ? (ep.bloggerPostUrl || '').trim() : '',
    legacyEmbedUrl: !isOdysee ? (ep.embedUrl || '').trim() : '',
    legacyEmbedProvider: !isOdysee ? (ep.embedProvider || '').trim() : '',
    legacyYoutubeUrl: !isOdysee ? (ep.youtubeUrl || '').trim() : '',
    durationSeconds: ep.durationSeconds,
    isFree: ep.isFree,
    isPublished: ep.isPublished,
    adDirectLink: ep.adDirectLink || '',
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
  onSaved: (message?: string) => Promise<void>;
}) {
  const [form, setForm] = useState<EpisodeFormState>(initialState);
  const [stableId] = useState<string>(() => initialState.id || generateStableDocId('ep'));
  const [saving, setSaving] = useState(false);
  const [uploadingThumb, setUploadingThumb] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [showEmbedHelp, setShowEmbedHelp] = useState(false);
  const [detectedDurationSec, setDetectedDurationSec] = useState<number | null>(null);
  const lastAutoDetectedUrlRef = useRef<string | null>(null);

  const parentDrama = dramas.find((d) => d.id === form.dramaId);
  const odyseeValidation = form.odyseeEmbedCode.trim()
    ? parseAndValidateOdyseeEmbed(form.odyseeEmbedCode)
    : null;
  const hasLegacySource = Boolean(
    form.legacyBloggerPostUrl || form.legacyEmbedUrl || form.legacyYoutubeUrl,
  );

  const validatedOdyseeUrl = odyseeValidation?.ok ? odyseeValidation.embedUrl : '';
  useEffect(() => {
    if (!validatedOdyseeUrl || lastAutoDetectedUrlRef.current === validatedOdyseeUrl) return;
    let cancelled = false;
    void resolveOdyseeMetadataPublic(validatedOdyseeUrl).then((meta) => {
      if (cancelled || !meta.ok || !meta.durationSeconds) return;
      lastAutoDetectedUrlRef.current = validatedOdyseeUrl;
      setDetectedDurationSec(meta.durationSeconds);
      setForm((prev) => ({
        ...prev,
        durationSeconds: meta.durationSeconds || prev.durationSeconds,
      }));
    });
    return () => {
      cancelled = true;
    };
  }, [validatedOdyseeUrl]);

  const handleUploadThumbnail = async (file: File | undefined) => {
    if (!file) return;
    setUploadingThumb(true);
    setErrorMsg(null);
    try {
      const url = await uploadImageToStorage(file, 'posters');
      setForm((prev) => ({ ...prev, thumbnailUrl: url }));
    } catch (err) {
      setErrorMsg(
        formatReadableFirestoreError(err, 'Thumbnail upload failed. Paste an HTTPS image URL instead.'),
      );
    } finally {
      setUploadingThumb(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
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
        'Episode thumbnail URL must be a valid https:// or /src/assets/ image URL.',
      );
      return;
    }

    const trimmedEmbed = form.odyseeEmbedCode.trim();
    const keepLegacySource = !trimmedEmbed && hasLegacySource;

    if (!keepLegacySource) {
      const parsedOdysee = parseAndValidateOdyseeEmbed(trimmedEmbed);
      if (parsedOdysee.ok === false) {
        setErrorMsg(parsedOdysee.error);
        return;
      }
    }

    const trimmedDirectLink = form.adDirectLink.trim();
    if (!form.isFree) {
      if (trimmedDirectLink && !isSafeExternalHttpUrl(trimmedDirectLink)) {
        setErrorMsg('Adsterra Direct Link must be a valid public https:// or http:// URL.');
        return;
      }
      if (!trimmedDirectLink && !form.adCampaignId.trim()) {
        setErrorMsg('Locked episode requires an Adsterra Direct Link (or a selected Ad Campaign).');
        return;
      }
    }

    setSaving(true);
    try {
      if (keepLegacySource) {
        await saveEpisodeAdmin({
          id: stableId,
          dramaId: parentDrama.id,
          dramaTitle: parentDrama.title,
          dramaPosterUrl: parentDrama.posterUrl,
          thumbnailUrl: form.thumbnailUrl.trim(),
          episodeNumber: form.episodeNumber,
          title: form.title,
          titleBn: form.titleBn,
          description: form.description,
          bloggerPostUrl: form.legacyBloggerPostUrl || '',
          embedUrl: form.legacyEmbedUrl || '',
          embedProvider: form.legacyEmbedProvider || '',
          youtubeUrl: form.legacyYoutubeUrl || '',
          preserveLegacyEmbed: Boolean(form.legacyEmbedUrl || form.legacyYoutubeUrl),
          durationSeconds: form.durationSeconds,
          isFree: form.isFree,
          isPublished: form.isPublished,
          adDirectLink: form.isFree ? '' : trimmedDirectLink,
          adCampaignId: form.isFree ? '' : form.adCampaignId,
        });
      } else {
        const parsedOdysee = parseAndValidateOdyseeEmbed(trimmedEmbed);
        if (parsedOdysee.ok === false) {
          throw new Error(parsedOdysee.error);
        }
        await saveEpisodeAdmin({
          id: stableId,
          dramaId: parentDrama.id,
          dramaTitle: parentDrama.title,
          dramaPosterUrl: parentDrama.posterUrl,
          thumbnailUrl: form.thumbnailUrl.trim(),
          episodeNumber: form.episodeNumber,
          title: form.title,
          titleBn: form.titleBn,
          description: form.description,
          bloggerPostUrl: '',
          embedCode: trimmedEmbed,
          embedUrl: parsedOdysee.embedUrl,
          embedProvider: parsedOdysee.embedProvider,
          youtubeUrl: '',
          durationSeconds: form.durationSeconds,
          isFree: form.isFree,
          isPublished: form.isPublished,
          adDirectLink: form.isFree ? '' : trimmedDirectLink,
          adCampaignId: form.isFree ? '' : form.adCampaignId,
        });
      }

      await onSaved(
        form.id
          ? `Episode "${form.title.trim()}" updated and verified in Firestore.`
          : `Episode "${form.title.trim()}" saved permanently to Firestore.`,
      );
      onClose();
    } catch (err) {
      setErrorMsg(
        formatReadableFirestoreError(err, 'Failed to save episode to Firestore. Please retry.'),
      );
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
            disabled={saving}
            onClick={onClose}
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

        {/* Odysee Embed Code Input */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <label htmlFor="episode-odysee-embed" className="text-xs text-zinc-300 font-medium">
              Odysee Embed Code (&lt;iframe&gt;) {hasLegacySource ? '(Optional to replace old source)' : '*'}
            </label>
            <button
              type="button"
              onClick={() => setShowEmbedHelp((p) => !p)}
              className="text-[11px] text-zinc-400 hover:text-zinc-200 inline-flex items-center gap-1"
            >
              <Info className="w-3.5 h-3.5" />
              <span>{showEmbedHelp ? 'Hide Odysee guide' : 'How to get Odysee embed code'}</span>
            </button>
          </div>

          <div className="relative">
            <Code2 className="w-4 h-4 text-zinc-500 absolute left-3 top-3 pointer-events-none" />
            <textarea
              id="episode-odysee-embed"
              rows={3}
              required={!hasLegacySource}
              maxLength={SCHEMA_LIMITS.EMBED_CODE_MAX}
              placeholder='<iframe id="odysee-iframe" width="560" height="315" src="https://odysee.com/$/embed/..." allowfullscreen></iframe>'
              value={form.odyseeEmbedCode}
              onChange={(e) => setForm({ ...form, odyseeEmbedCode: e.target.value })}
              className="w-full pl-9 pr-3 py-2.5 rounded-xl bg-[#09090B] border border-white/10 text-xs text-white font-mono-tabular leading-relaxed"
            />
          </div>

          {hasLegacySource && !form.odyseeEmbedCode.trim() && (
            <p className="text-xs text-zinc-400 bg-zinc-900/80 border border-white/10 rounded-lg px-3 py-2">
              এই এপিসোডে আগে থেকেই একটি ভিডিও সোর্স ({form.legacyEmbedProvider || 'YouTube/Blogger'}) সেভ করা আছে। Odysee-তে পরিবর্তন করতে চাইলে উপরে Odysee এমবেড কোড পেস্ট করুন, অথবা পুরোনো সোর্স রাখতে খালি রাখুন।
            </p>
          )}

          {odyseeValidation && (
            <div
              className={`text-xs rounded-lg px-3 py-2 border ${
                odyseeValidation.ok
                  ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                  : 'border-amber-500/30 bg-amber-500/10 text-amber-300'
              }`}
            >
              {odyseeValidation.ok ? (
                <div className="flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span className="truncate">
                    Valid Odysee Embed Ready (<span className="font-mono-tabular">odysee.com</span>)
                  </span>
                </div>
              ) : (
                <span>{odyseeValidation.error}</span>
              )}
            </div>
          )}

          {showEmbedHelp && (
            <div className="rounded-xl bg-[#09090B] border border-white/10 p-3 text-[11px] text-zinc-400 space-y-1.5">
              <p className="text-zinc-300 font-medium">
                Odysee ভিডিওর নিচে Share → Embed → Copy কোডটি এখানে পেস্ট করুন (অথবা সরাসরি Odysee ভিডিও লিংক দিন)।
              </p>
              <p>
                Accepted formats: Odysee <span className="font-mono-tabular">&lt;iframe&gt;</span>{' '}
                embed code (<span className="font-mono-tabular">https://odysee.com/$/embed/...</span>)
                or a direct <span className="font-mono-tabular">https://odysee.com/...</span> video
                URL. Script tags and unsafe attributes are blocked automatically.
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
            <span>
              Duration (Seconds){' '}
              {detectedDurationSec ? (
                <span className="text-emerald-400 font-medium">
                  · Auto-detected: {detectedDurationSec}s
                </span>
              ) : null}
            </span>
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
              checked={!form.isFree}
              onChange={(e) => setForm({ ...form, isFree: !e.target.checked })}
              className="rounded border-zinc-700 bg-zinc-900 text-rose-600"
            />
            <span className="inline-flex items-center gap-1.5">
              <Lock className="w-3.5 h-3.5 text-amber-400" />
              <span>Lock Episode (Adsterra Direct Link / Ad Required)</span>
            </span>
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

        {!form.isFree && (
          <div className="rounded-xl bg-[#09090B] border border-amber-500/30 p-4 space-y-3">
            <label className="block space-y-1.5 text-xs text-zinc-200">
              <span className="font-medium flex items-center gap-1.5 text-amber-300">
                <Link2 className="w-3.5 h-3.5" />
                <span>
                  Adsterra Direct Link URL {form.adCampaignId ? '(Optional if Campaign Selected)' : '*'}
                </span>
              </span>
              <input
                type="url"
                required={!form.adCampaignId}
                maxLength={SCHEMA_LIMITS.URL_MAX}
                placeholder="https://www.profitablecpmrate.com/..."
                value={form.adDirectLink}
                onChange={(e) => setForm({ ...form, adDirectLink: e.target.value })}
                className="w-full min-h-[40px] px-3 py-2 rounded-xl bg-[#141418] border border-white/10 text-xs sm:text-sm text-white font-mono-tabular"
              />
              <span className="block text-[11px] text-zinc-400">
                দর্শক এই লক করা এপিসোডে ক্লিক করলে সরাসরি এই Adsterra লিংকটি ওপেন হবে এবং ১৫ সেকেন্ড ভিজিটের পর এপিসোড আনলক হবে।
              </span>
            </label>

            {campaigns.length > 0 && (
              <label className="block space-y-1.5 text-xs text-zinc-400">
                <span>Or Use Saved Ad Campaign (Optional)</span>
                <select
                  value={form.adCampaignId}
                  onChange={(e) => setForm({ ...form, adCampaignId: e.target.value })}
                  className="w-full min-h-[38px] px-3 py-2 rounded-xl bg-[#141418] border border-white/10 text-xs text-white"
                >
                  <option value="">Use Adsterra Direct Link above</option>
                  {campaigns.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({c.provider})
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
        )}

        <div className="flex items-center justify-end gap-3 pt-4 border-t border-white/10">
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            className="min-h-[40px] px-4 py-2 rounded-xl bg-zinc-900 border border-white/10 text-sm text-zinc-300 disabled:opacity-40"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving}
            className="min-h-[40px] px-5 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white text-sm font-semibold"
          >
            {saving ? 'Saving to Firestore...' : 'Save Episode'}
          </button>
        </div>
      </form>
    </div>
  );
}
