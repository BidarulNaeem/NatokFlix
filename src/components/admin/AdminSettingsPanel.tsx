import { useEffect, useState } from 'react';
import { Check, Plus, Trash2, Upload } from 'lucide-react';
import { useApp } from '../../contexts/AppContext';
import { formatReadableFirestoreError } from '../../lib/firebase';
import {
  saveWebsiteSettingsAdmin,
  setMonetagEnabledAdmin,
  uploadImageToStorage,
} from '../../lib/firestoreService';
import { SCHEMA_LIMITS } from '../../lib/validation';
import type { Drama, Language, WebsiteSettings } from '../../types/drama';

export function AdminSettingsPanel({
  initialSettings,
  dramas,
  onSaved,
}: {
  initialSettings: WebsiteSettings;
  dramas: Drama[];
  onSaved: () => Promise<void>;
}) {
  const { refreshSettings, firebaseAdminAuthorized, firebaseConnecting, connectFirebaseAdmin } =
    useApp();
  const [form, setForm] = useState<WebsiteSettings>(initialSettings);
  const [newCategory, setNewCategory] = useState('');
  const [saving, setSaving] = useState(false);
  const [togglingMonetag, setTogglingMonetag] = useState(false);
  const [uploadingLogo, setUploadingLogo] = useState(false);
  const [savedToast, setSavedToast] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    setForm(initialSettings);
  }, [initialSettings]);

  const handleAddCategory = () => {
    const trimmed = newCategory.trim().slice(0, SCHEMA_LIMITS.CATEGORY_MAX);
    if (!trimmed) return;
    if (form.categories.includes(trimmed)) {
      setNewCategory('');
      return;
    }
    if (form.categories.length >= SCHEMA_LIMITS.CATEGORIES_MAX_COUNT) {
      setErrorMsg(`Maximum ${SCHEMA_LIMITS.CATEGORIES_MAX_COUNT} categories allowed.`);
      return;
    }
    setForm({ ...form, categories: [...form.categories, trimmed] });
    setNewCategory('');
  };

  const handleLogoUpload = async (file: File | undefined) => {
    if (!file) return;
    setUploadingLogo(true);
    setErrorMsg(null);
    try {
      const url = await uploadImageToStorage(file, 'logos');
      setForm((prev) => ({ ...prev, logoUrl: url }));
    } catch (err) {
      setErrorMsg(formatReadableFirestoreError(err, 'Logo upload failed.'));
    } finally {
      setUploadingLogo(false);
    }
  };

  const handleToggleMonetagImmediate = async () => {
    if (togglingMonetag) return;
    const nextEnabled = form.monetagEnabled === false;
    setTogglingMonetag(true);
    setErrorMsg(null);
    setSavedToast(false);
    try {
      if (!firebaseAdminAuthorized) {
        const connected = await connectFirebaseAdmin();
        if (!connected) {
          return;
        }
      }
      await setMonetagEnabledAdmin(nextEnabled);
      setForm((prev) => ({ ...prev, monetagEnabled: nextEnabled }));
      await refreshSettings();
      setSavedToast(true);
    } catch (err) {
      setErrorMsg(formatReadableFirestoreError(err, 'Failed to update Monetag ads status.'));
    } finally {
      setTogglingMonetag(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    setErrorMsg(null);
    setSavedToast(false);
    try {
      await saveWebsiteSettingsAdmin(form);
      await onSaved();
      setSavedToast(true);
    } catch (err) {
      setErrorMsg(formatReadableFirestoreError(err, 'Failed to save website settings.'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="max-w-3xl space-y-6">
      {errorMsg && (
        <p className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded-xl p-3.5">
          {errorMsg}
        </p>
      )}

      {savedToast && (
        <div className="text-xs text-emerald-300 bg-emerald-500/10 border border-emerald-500/30 rounded-xl p-3.5 flex items-center gap-2">
          <Check className="w-4 h-4" />
          <span>Website settings saved permanently and verified in Firestore.</span>
        </div>
      )}

      {/* Branding */}
      <div className="rounded-2xl bg-[#141418] border border-white/10 p-6 space-y-4">
        <h3 className="text-base font-semibold text-white">Platform Branding</h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <label className="block space-y-1.5 text-xs text-zinc-300">
            <span>Website Name (English) *</span>
            <input
              required
              maxLength={SCHEMA_LIMITS.SITE_NAME_MAX}
              value={form.siteName}
              onChange={(e) => setForm({ ...form, siteName: e.target.value })}
              className="w-full min-h-[40px] px-3 py-2 rounded-xl bg-[#09090B] border border-white/10 text-sm text-white"
            />
          </label>
          <label className="block space-y-1.5 text-xs text-zinc-300">
            <span>Website Name (Bengali)</span>
            <input
              maxLength={SCHEMA_LIMITS.SITE_NAME_MAX}
              value={form.siteNameBn || ''}
              onChange={(e) => setForm({ ...form, siteNameBn: e.target.value })}
              className="w-full min-h-[40px] px-3 py-2 rounded-xl bg-[#09090B] border border-white/10 text-sm text-white"
            />
          </label>
        </div>

        <div className="space-y-2">
          <label className="block text-xs text-zinc-300">
            Website Logo &amp; Favicon URL (Optional)
          </label>
          <div className="flex flex-col sm:flex-row gap-3">
            <input
              maxLength={SCHEMA_LIMITS.URL_MAX}
              value={form.logoUrl || ''}
              onChange={(e) => setForm({ ...form, logoUrl: e.target.value })}
              placeholder="https://..."
              className="flex-1 min-h-[40px] px-3 py-2 rounded-xl bg-[#09090B] border border-white/10 text-sm text-white"
            />
            <label className="min-h-[40px] px-4 py-2 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-white/10 text-xs text-zinc-200 inline-flex items-center justify-center gap-2 cursor-pointer">
              <Upload className="w-3.5 h-3.5" />
              <span>{uploadingLogo ? 'Uploading...' : 'Upload Logo'}</span>
              <input
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => void handleLogoUpload(e.target.files?.[0])}
              />
            </label>
          </div>
        </div>
      </div>

      {/* Homepage & Access Policy */}
      <div className="rounded-2xl bg-[#141418] border border-white/10 p-6 space-y-4">
        <h3 className="text-base font-semibold text-white">Homepage & Playback Policy</h3>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <label className="block space-y-1.5 text-xs text-zinc-300">
            <span>Featured Banner Drama</span>
            <select
              value={form.featuredDramaId || ''}
              onChange={(e) => setForm({ ...form, featuredDramaId: e.target.value })}
              className="w-full min-h-[40px] px-3 py-2 rounded-xl bg-[#09090B] border border-white/10 text-sm text-white"
            >
              <option value="">Auto (First Featured Drama)</option>
              {dramas.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.title}
                </option>
              ))}
            </select>
          </label>

          <label className="block space-y-1.5 text-xs text-zinc-300">
            <span>Default Language</span>
            <select
              value={form.defaultLanguage}
              onChange={(e) => {
                const val = e.target.value;
                const nextLang: Language =
                  val === 'bn' ? 'bn' : val === 'hi' ? 'hi' : 'en';
                setForm({ ...form, defaultLanguage: nextLang });
              }}
              className="w-full min-h-[40px] px-3 py-2 rounded-xl bg-[#09090B] border border-white/10 text-sm text-white"
            >
              <option value="en">English</option>
              <option value="bn">Bengali (বাংলা)</option>
              <option value="hi">Hindi (हिन्दी)</option>
            </select>
          </label>

          <label className="block space-y-1.5 text-xs text-zinc-300">
            <span>Episode Unlock Persistence</span>
            <select
              value={form.unlockPolicy}
              onChange={(e) =>
                setForm({
                  ...form,
                  unlockPolicy:
                    e.target.value === 'session_only' ? 'session_only' : 'account_persistent',
                })
              }
              className="w-full min-h-[40px] px-3 py-2 rounded-xl bg-[#09090B] border border-white/10 text-sm text-white"
            >
              <option value="account_persistent">Account + Session</option>
              <option value="session_only">Current Session Only</option>
            </select>
          </label>
        </div>

        <div className="pt-3 border-t border-white/10 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-0.5">
            <p className="text-sm font-medium text-white">Monetag Ads (Multitag Zone 324691)</p>
            <p className="text-xs text-zinc-400">
              Enable or disable all Monetag ads globally across the website (saves immediately).
            </p>
          </div>
          <div className="flex items-center gap-3 shrink-0">
            <span className="text-xs font-mono-tabular text-zinc-300">
              {togglingMonetag ? 'Saving...' : form.monetagEnabled === true ? 'ON' : 'OFF'}
            </span>
            <button
              type="button"
              role="switch"
              aria-checked={form.monetagEnabled === true}
              aria-label="Toggle Monetag Ads in Website Settings"
              disabled={togglingMonetag || firebaseConnecting}
              onClick={() => void handleToggleMonetagImmediate()}
              className={`relative inline-flex h-7 w-13 shrink-0 cursor-pointer items-center rounded-full border transition-colors focus:outline-none focus:ring-2 focus:ring-rose-500 disabled:opacity-50 ${
                form.monetagEnabled === true
                  ? 'bg-emerald-600 border-emerald-500/40'
                  : 'bg-zinc-800 border-white/10'
              }`}
            >
              <span
                className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform ${
                  form.monetagEnabled === true ? 'translate-x-7' : 'translate-x-1'
                }`}
              />
            </button>
          </div>
        </div>
      </div>

      {/* Categories */}
      <div className="rounded-2xl bg-[#141418] border border-white/10 p-6 space-y-4">
        <h3 className="text-base font-semibold text-white">Drama Categories</h3>
        <div className="flex gap-2">
          <input
            value={newCategory}
            onChange={(e) => setNewCategory(e.target.value)}
            placeholder="Add category (e.g. Historical)"
            maxLength={SCHEMA_LIMITS.CATEGORY_MAX}
            className="flex-1 min-h-[40px] px-3 py-2 rounded-xl bg-[#09090B] border border-white/10 text-sm text-white"
          />
          <button
            type="button"
            onClick={handleAddCategory}
            className="min-h-[40px] px-4 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-sm text-white inline-flex items-center gap-1.5"
          >
            <Plus className="w-4 h-4" />
            <span>Add</span>
          </button>
        </div>
        <div className="divide-y divide-white/10 border border-white/10 rounded-xl overflow-hidden">
          {form.categories.map((cat) => (
            <div
              key={cat}
              className="flex items-center justify-between px-4 py-2.5 bg-[#09090B] text-sm text-zinc-200"
            >
              <span>{cat}</span>
              <button
                type="button"
                disabled={form.categories.length <= 1}
                onClick={() =>
                  setForm({
                    ...form,
                    categories: form.categories.filter((c) => c !== cat),
                  })
                }
                aria-label={`Remove ${cat}`}
                className="p-1.5 text-zinc-400 hover:text-rose-400 disabled:opacity-30"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </div>
          ))}
        </div>
      </div>

      {/* SEO */}
      <div className="rounded-2xl bg-[#141418] border border-white/10 p-6 space-y-4">
        <h3 className="text-base font-semibold text-white">Basic SEO Settings</h3>
        <label className="block space-y-1.5 text-xs text-zinc-300">
          <span>SEO Page Title</span>
          <input
            maxLength={SCHEMA_LIMITS.SEO_TITLE_MAX}
            value={form.seoTitle || ''}
            onChange={(e) => setForm({ ...form, seoTitle: e.target.value })}
            className="w-full min-h-[40px] px-3 py-2 rounded-xl bg-[#09090B] border border-white/10 text-sm text-white"
          />
        </label>
        <label className="block space-y-1.5 text-xs text-zinc-300">
          <span>SEO Meta Description</span>
          <textarea
            rows={2}
            maxLength={SCHEMA_LIMITS.SEO_DESC_MAX}
            value={form.seoDescription || ''}
            onChange={(e) => setForm({ ...form, seoDescription: e.target.value })}
            className="w-full px-3 py-2 rounded-xl bg-[#09090B] border border-white/10 text-sm text-white"
          />
        </label>
      </div>

      <div className="flex justify-end">
        <button
          type="submit"
          disabled={saving}
          className="min-h-[44px] px-6 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white text-sm font-semibold"
        >
          {saving ? 'Saving to Firestore...' : 'Save Settings'}
        </button>
      </div>
    </form>
  );
}
