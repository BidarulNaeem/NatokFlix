import { useState } from 'react';
import { Check, Code2, Copy, Download, FileCode2, FileJson, Wrench } from 'lucide-react';
import { Link } from 'react-router-dom';

interface ExportAsset {
  id: string;
  title: string;
  filename: string;
  path: string;
  mimeType: string;
  description: string;
  icon: typeof FileCode2;
}

const ASSETS: ExportAsset[] = [
  {
    id: 'theme',
    title: 'Blogger XML Theme (থিম ফাইল)',
    filename: 'natokflix-blogger-theme.xml',
    path: '/blogger-theme/natokflix-blogger-theme.xml',
    mimeType: 'application/xml;charset=utf-8',
    description:
      'সম্পূর্ণ ডার্ক সিনেমাটিক NatokFlix থিম — Odysee/YouTube/MP4 প্লেয়ার, ২৫ সেকেন্ড ডিরেক্ট-লিংক আনলক + ক্যাপচা, সার্চ, ক্যাটাগরি ফিল্টার, বাংলা/ইংরেজি/হিন্দি সুইচ ও Monetag ON/OFF সুইচসহ।',
    icon: FileCode2,
  },
  {
    id: 'posts',
    title: 'Dramas & Episodes Import XML',
    filename: 'natokflix-blogger-posts-import.xml',
    path: '/blogger-theme/natokflix-blogger-posts-import.xml',
    mimeType: 'application/xml;charset=utf-8',
    description:
      'আপনার আগের ২টি নাটক (Cute Baby Assists ও Supreme Master) এবং সব ৬টি এপিসোডের রেডি ইমপোর্ট ফাইল।',
    icon: FileJson,
  },
  {
    id: 'generator',
    title: 'Drama Post Generator (HTML টুল)',
    filename: 'natokflix-post-generator.html',
    path: '/blogger-theme/natokflix-post-generator.html',
    mimeType: 'text/html;charset=utf-8',
    description:
      'নতুন নাটক ও এপিসোড সহজে যোগ করার অফলাইন টুল — ব্রাউজারে ওপেন করে তথ্য দিন, HTML কোড কপি করে Blogger পোস্টে পেস্ট করুন।',
    icon: Wrench,
  },
];

export function BloggerExportPage() {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [previewAsset, setPreviewAsset] = useState<{ title: string; filename: string; content: string } | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadText = async (asset: ExportAsset): Promise<string> => {
    const res = await fetch(asset.path, { cache: 'no-store' });
    if (!res.ok) {
      throw new Error(`Could not load ${asset.filename} (HTTP ${res.status}).`);
    }
    return await res.text();
  };

  const handleDownload = async (asset: ExportAsset) => {
    setBusyId(asset.id);
    setErrorMsg(null);
    try {
      const content = await loadText(asset);
      const blob = new Blob([content], { type: asset.mimeType });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = asset.filename;
      link.style.display = 'none';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      window.setTimeout(() => URL.revokeObjectURL(url), 1500);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Download failed. Try Copy Code instead.');
    } finally {
      setBusyId(null);
    }
  };

  const handleCopy = async (asset: ExportAsset) => {
    setBusyId(asset.id);
    setErrorMsg(null);
    try {
      const content = await loadText(asset);
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(content);
      } else {
        setPreviewAsset({ title: asset.title, filename: asset.filename, content });
      }
      setCopiedId(asset.id);
      window.setTimeout(() => setCopiedId((prev) => (prev === asset.id ? null : prev)), 2500);
    } catch {
      try {
        const content = await loadText(asset);
        setPreviewAsset({ title: asset.title, filename: asset.filename, content });
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Could not load file.');
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleShowCode = async (asset: ExportAsset) => {
    setBusyId(asset.id);
    setErrorMsg(null);
    try {
      const content = await loadText(asset);
      setPreviewAsset({ title: asset.title, filename: asset.filename, content });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not load file.');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 py-10 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold text-white tracking-tight">
            NatokFlix Blogger Kit
          </h1>
          <p className="text-sm text-zinc-400 mt-1">
            ফাইলগুলো সরাসরি ডাউনলোড করুন, অথবা <span className="text-zinc-200 font-medium">Copy Code</span> করে Blogger → Theme → Edit HTML এ পেস্ট করুন।
          </p>
        </div>
        <Link
          to="/admin/dashboard"
          className="min-h-[38px] px-4 py-2 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-white/10 text-xs font-medium text-zinc-200 inline-flex items-center"
        >
          Back to Admin
        </Link>
      </div>

      {errorMsg && (
        <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 p-3.5 text-xs text-rose-200">
          {errorMsg}
        </div>
      )}

      <div className="space-y-4">
        {ASSETS.map((asset) => {
          const Icon = asset.icon;
          const isBusy = busyId === asset.id;
          const isCopied = copiedId === asset.id;
          return (
            <div
              key={asset.id}
              className="rounded-2xl bg-[#141418] border border-white/10 p-5 sm:p-6 space-y-4"
            >
              <div className="flex items-start gap-3.5">
                <div className="w-10 h-10 rounded-xl bg-rose-600/15 border border-rose-500/30 flex items-center justify-center text-rose-400 shrink-0">
                  <Icon className="w-5 h-5" />
                </div>
                <div className="min-w-0 flex-1">
                  <h2 className="text-base font-semibold text-white">{asset.title}</h2>
                  <p className="text-xs text-zinc-500 font-mono-tabular mt-0.5">{asset.filename}</p>
                  <p className="text-xs sm:text-sm text-zinc-300 mt-2 leading-relaxed">
                    {asset.description}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => void handleDownload(asset)}
                  className="min-h-[40px] px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white text-xs sm:text-sm font-semibold inline-flex items-center gap-2 transition-colors"
                >
                  <Download className="w-4 h-4" />
                  <span>{isBusy ? 'Preparing...' : 'Download File'}</span>
                </button>
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => void handleCopy(asset)}
                  className="min-h-[40px] px-4 py-2 rounded-xl bg-zinc-900 hover:bg-zinc-800 disabled:opacity-50 border border-white/10 text-zinc-100 text-xs sm:text-sm font-medium inline-flex items-center gap-2 transition-colors"
                >
                  {isCopied ? (
                    <Check className="w-4 h-4 text-emerald-400" />
                  ) : (
                    <Copy className="w-4 h-4" />
                  )}
                  <span>{isCopied ? 'Copied!' : 'Copy Code'}</span>
                </button>
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => void handleShowCode(asset)}
                  className="min-h-[40px] px-4 py-2 rounded-xl bg-zinc-900 hover:bg-zinc-800 disabled:opacity-50 border border-white/10 text-zinc-300 text-xs sm:text-sm font-medium inline-flex items-center gap-2 transition-colors"
                >
                  <Code2 className="w-4 h-4" />
                  <span>View Code</span>
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {previewAsset && (
        <div className="rounded-2xl bg-[#141418] border border-white/15 p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-white">{previewAsset.filename}</h3>
              <p className="text-xs text-zinc-400">
                ভেতরে ক্লিক করে <span className="text-zinc-200">Ctrl + A</span> এবং <span className="text-zinc-200">Ctrl + C</span> দিয়ে পুরো কোড কপি করে নিন।
              </p>
            </div>
            <button
              type="button"
              onClick={() => setPreviewAsset(null)}
              className="px-3 py-1.5 rounded-lg bg-zinc-900 border border-white/10 text-xs text-zinc-300 hover:text-white"
            >
              Close
            </button>
          </div>
          <textarea
            readOnly
            value={previewAsset.content}
            onFocus={(e) => e.currentTarget.select()}
            className="w-full h-72 rounded-xl bg-[#09090B] border border-white/10 p-3 text-xs font-mono-tabular text-zinc-200 focus:outline-none focus:border-rose-500/50"
          />
        </div>
      )}

      <div className="rounded-2xl bg-[#141418] border border-white/10 p-5 sm:p-6 space-y-2.5 text-xs sm:text-sm text-zinc-300">
        <h3 className="text-base font-semibold text-white">Blogger এ সেটআপ করার নিয়ম</h3>
        <p>
          <span className="text-white font-semibold">১. থিম বসান:</span> উপরের{' '}
          <span className="text-rose-400 font-medium">Blogger XML Theme</span> এর{' '}
          <span className="text-zinc-100 font-medium">Copy Code</span> বাটনে ক্লিক করুন → Blogger →{' '}
          <span className="text-zinc-100 font-medium">Theme → Edit HTML</span> এ পুরোনো সব কোড মুছে পেস্ট করে{' '}
          <span className="text-zinc-100 font-medium">Save</span> করুন।
        </p>
        <p>
          <span className="text-white font-semibold">২. আগের নাটক ইমপোর্ট:</span>{' '}
          <span className="text-zinc-100 font-medium">natokflix-blogger-posts-import.xml</span> ডাউনলোড করে
          Blogger → <span className="text-zinc-100 font-medium">Settings → Manage blog → Import content</span> এ আপলোড করুন।
        </p>
        <p>
          <span className="text-white font-semibold">৩. নতুন নাটক আপলোড:</span>{' '}
          <span className="text-zinc-100 font-medium">natokflix-post-generator.html</span> ব্রাউজারে খুলে নাটক ও এপিসোডের তথ্য দিয়ে কোড কপি করে Blogger →{' '}
          <span className="text-zinc-100 font-medium">New Post → HTML View</span> এ পেস্ট করে Publish করুন।
        </p>
      </div>
    </div>
  );
}
