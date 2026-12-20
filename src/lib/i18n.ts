import type { Language } from '../types/drama';

export const LANGUAGE_OPTIONS: { code: Language; label: string; nativeLabel: string }[] = [
  { code: 'en', label: 'English', nativeLabel: 'English' },
  { code: 'bn', label: 'Bengali', nativeLabel: 'বাংলা' },
  { code: 'hi', label: 'Hindi', nativeLabel: 'हिन्दी' },
];

const translations = {
  en: {
    home: 'Home',
    allDramas: 'All Dramas',
    categories: 'Categories',
    latestEpisodes: 'Latest Episodes',
    search: 'Search',
    watchNow: 'Watch Now',
    viewDetails: 'Details',
    featuredDrama: 'Featured Premiere',
    trendingDramas: 'Trending Dramas',
    latestDramas: 'Latest Dramas',
    recentlyAddedEpisodes: 'Recently Added Episodes',
    browseByCategory: 'Browse by Category',
    searchPlaceholder: 'Search dramas by title, Bengali name, or category...',
    episodesLabel: 'Episodes',
    episodeLabel: 'Episode',
    viewsLabel: 'views',
    freeBadge: 'Free',
    lockedBadge: 'Locked',
    unlockedBadge: 'Unlocked',
    noDramasTitle: 'No published dramas yet',
    noDramasSubtitle:
      'New short dramas will appear here automatically as soon as they are published.',
    playEpisode: 'Play Episode',
    unlockEpisode: 'Unlock Episode',
    nextEpisode: 'Next Episode',
    upNext: 'Up Next',
    episodeLockedTitle: 'Episode Locked',
    episodeLockedDesc:
      'This episode requires a verified rewarded advertisement completion before playback can begin.',
    watchAdToUnlock: 'Open Sponsored Ad',
    awaitingVerification: 'Awaiting Verified Provider Callback',
    noAutoFakeUnlock:
      'External URL visits alone cannot verify ad completion. Playback unlocks only after the server receives a signed provider callback.',
    releaseLabel: 'Release',
    categoryLabel: 'Category',
    totalEpisodesLabel: 'Total Episodes',
    allCategories: 'All',
    noResults: 'No matching dramas or episodes found.',
    languageToggle: 'English',
    continueWatching: 'Resume',
    statusOngoing: 'Ongoing',
    statusCompleted: 'Completed',
    watchOnBlogger: 'Watch on Blogger',
    loadingVideoPlayer: 'Loading Blogger post...',
    bloggerFallbackDesc:
      'This Blogger post cannot be displayed inside an embedded frame. Open the original Blogger post below.',
    dubbingHeading: 'Choose Dubbing Language',
    dubbingSub: 'Filter dramas by audio dubbing',
    allDubbing: 'All Dubbing',
    dubEn: 'English Dub',
    dubBn: 'Bangla Dub',
    dubHi: 'Hindi Dub',
    dubBadgeEn: 'EN DUB',
    dubBadgeBn: 'BN DUB',
    dubBadgeHi: 'HI DUB',
    noDubbingResults: 'No dramas found for this dubbing language yet.',
    footerRights: 'All rights reserved.',
  },
  bn: {
    home: 'হোম',
    allDramas: 'সকল নাটক',
    categories: 'ক্যাটাগরি',
    latestEpisodes: 'নতুন পর্ব',
    search: 'খুঁজুন',
    watchNow: 'এখনই দেখুন',
    viewDetails: 'বিস্তারিত',
    featuredDrama: 'বিশেষ প্রিমিয়ার',
    trendingDramas: 'জনপ্রিয় নাটক',
    latestDramas: 'সর্বশেষ নাটক',
    recentlyAddedEpisodes: 'সম্প্রতি যুক্ত পর্বসমূহ',
    browseByCategory: 'ক্যাটাগরি অনুযায়ী দেখুন',
    searchPlaceholder: 'নাটকের নাম, বাংলা শিরোনাম বা ক্যাটাগরি লিখুন...',
    episodesLabel: 'পর্ব',
    episodeLabel: 'পর্ব',
    viewsLabel: 'ভিউ',
    freeBadge: 'ফ্রি',
    lockedBadge: 'লক করা',
    unlockedBadge: 'আনলকড',
    noDramasTitle: 'এখনও কোনো নাটক প্রকাশিত হয়নি',
    noDramasSubtitle:
      'নতুন নাটক প্রকাশিত হলেই স্বয়ংক্রিয়ভাবে এখানে প্রদর্শিত হবে।',
    playEpisode: 'পর্ব দেখুন',
    unlockEpisode: 'পর্ব আনলক করুন',
    nextEpisode: 'পরবর্তী পর্ব',
    upNext: 'এরপর',
    episodeLockedTitle: 'পর্বটি লক করা আছে',
    episodeLockedDesc:
      'এই পর্বটি দেখার জন্য একটি যাচাইকৃত স্পন্সরড বিজ্ঞাপন সম্পন্ন করা প্রয়োজন।',
    watchAdToUnlock: 'স্পন্সরড বিজ্ঞাপন দেখুন',
    awaitingVerification: 'প্রোভাইডার ভেরিফিকেশনের অপেক্ষায়',
    noAutoFakeUnlock:
      'শুধুমাত্র বাহ্যিক লিংক ভিজিট করলে বিজ্ঞাপন দেখা প্রমাণিত হয় না। সার্ভার-ভিত্তিক ভেরিফিকেশনের পরই পর্ব আনলক হবে।',
    releaseLabel: 'মুক্তি',
    categoryLabel: 'ক্যাটাগরি',
    totalEpisodesLabel: 'মোট পর্ব',
    allCategories: 'সবগুলো',
    noResults: 'কোনো নাটক বা পর্ব খুঁজে পাওয়া যায়নি।',
    languageToggle: 'বাংলা',
    continueWatching: 'চালিয়ে যান',
    statusOngoing: 'চলমান',
    statusCompleted: 'সমাপ্ত',
    watchOnBlogger: 'ব্লগারে দেখুন',
    loadingVideoPlayer: 'ব্লগার পোস্ট লোড হচ্ছে...',
    bloggerFallbackDesc:
      'এই ব্লগার পোস্টটি এম্বেড ফ্রেমে প্রদর্শন করা যাচ্ছে না। নিচের বাটনে ক্লিক করে সরাসরি ব্লগার পোস্টটি দেখুন।',
    dubbingHeading: 'ডাবিং ভাষা বেছে নিন',
    dubbingSub: 'পছন্দের ভাষার ডাবিং নাটক ফিল্টার করুন',
    allDubbing: 'সব ডাবিং',
    dubEn: 'ইংরেজি ডাব',
    dubBn: 'বাংলা ডাব',
    dubHi: 'হিন্দি ডাব',
    dubBadgeEn: 'EN DUB',
    dubBadgeBn: 'বাংলা ডাব',
    dubBadgeHi: 'হিন্দি ডাব',
    noDubbingResults: 'এই ডাবিং ভাষায় এখনও কোনো নাটক যুক্ত হয়নি।',
    footerRights: 'সর্বস্বত্ব সংরক্ষিত।',
  },
  hi: {
    home: 'होम',
    allDramas: 'सभी ड्रामा',
    categories: 'श्रेणियाँ',
    latestEpisodes: 'नए एपिसोड',
    search: 'खोजें',
    watchNow: 'अभी देखें',
    viewDetails: 'विवरण',
    featuredDrama: 'विशेष प्रीमियर',
    trendingDramas: 'ट्रेंडिंग ड्रामा',
    latestDramas: 'नवीनतम ड्रामा',
    recentlyAddedEpisodes: 'हाल ही में जोड़े गए एपिसोड',
    browseByCategory: 'श्रेणी के अनुसार देखें',
    searchPlaceholder: 'ड्रामा का नाम, शीर्षक या श्रेणी खोजें...',
    episodesLabel: 'एपिसोड',
    episodeLabel: 'एपिसोड',
    viewsLabel: 'व्यूज़',
    freeBadge: 'फ्री',
    lockedBadge: 'लॉक',
    unlockedBadge: 'अनलॉक',
    noDramasTitle: 'अभी कोई ड्रामा प्रकाशित नहीं हुआ है',
    noDramasSubtitle:
      'नए शॉर्ट ड्रामा प्रकाशित होते ही यहाँ अपने आप दिखाई देंगे।',
    playEpisode: 'एपिसोड चलाएं',
    unlockEpisode: 'एपिसोड अनलॉक करें',
    nextEpisode: 'अगला एपिसोड',
    upNext: 'आगे',
    episodeLockedTitle: 'एपिसोड लॉक है',
    episodeLockedDesc:
      'इस एपिसोड को देखने के लिए एक सत्यापित स्पॉन्सर्ड विज्ञापन पूरा करना आवश्यक है।',
    watchAdToUnlock: 'स्पॉन्सर्ड विज्ञापन देखें',
    awaitingVerification: 'प्रोवाइडर वेरिफिकेशन की प्रतीक्षा',
    noAutoFakeUnlock:
      'केवल बाहरी लिंक देखने से विज्ञापन पूरा नहीं माना जाता। सर्वर वेरिफिकेशन के बाद ही एपिसोड अनलॉक होगा।',
    releaseLabel: 'रिलीज़',
    categoryLabel: 'श्रेणी',
    totalEpisodesLabel: 'कुल एपिसोड',
    allCategories: 'सभी',
    noResults: 'कोई ड्रामा या एपिसोड नहीं मिला।',
    languageToggle: 'हिन्दी',
    continueWatching: 'जारी रखें',
    statusOngoing: 'जारी है',
    statusCompleted: 'पूर्ण',
    watchOnBlogger: 'ब्लॉगर पर देखें',
    loadingVideoPlayer: 'ब्लॉगर पोस्ट लोड हो रहा है...',
    bloggerFallbackDesc:
      'यह ब्लॉगर पोस्ट एम्बेडेड फ्रेम में नहीं दिखाया जा सकता। नीचे क्लिक करके सीधे ब्लॉगर पर देखें।',
    dubbingHeading: 'डबिंग भाषा चुनें',
    dubbingSub: 'अपनी पसंदीदा भाषा में ड्रामा फ़िल्टर करें',
    allDubbing: 'सभी डबिंग',
    dubEn: 'अंग्रेज़ी डब',
    dubBn: 'बांग्ला डब',
    dubHi: 'हिन्दी डब',
    dubBadgeEn: 'EN DUB',
    dubBadgeBn: 'बांग्ला डब',
    dubBadgeHi: 'हिन्दी डब',
    noDubbingResults: 'इस डबिंग भाषा में अभी कोई ड्रामा उपलब्ध नहीं है।',
    footerRights: 'सर्वाधिकार सुरक्षित।',
  },
} as const;

export type TranslationKey = keyof typeof translations.en;

export function t(lang: Language, key: TranslationKey): string {
  return translations[lang]?.[key] || translations.en[key];
}

export function getDubbingLabel(uiLang: Language, dubLang?: 'en' | 'bn' | 'hi'): string {
  if (dubLang === 'en') return t(uiLang, 'dubEn');
  if (dubLang === 'bn') return t(uiLang, 'dubBn');
  if (dubLang === 'hi') return t(uiLang, 'dubHi');
  return '';
}

export function getDubbingBadge(uiLang: Language, dubLang?: 'en' | 'bn' | 'hi'): string {
  if (dubLang === 'en') return t(uiLang, 'dubBadgeEn');
  if (dubLang === 'bn') return t(uiLang, 'dubBadgeBn');
  if (dubLang === 'hi') return t(uiLang, 'dubBadgeHi');
  return '';
}
