import type { Language } from '../types/drama';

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
    languageToggle: 'বাংলা',
    continueWatching: 'Resume',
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
    languageToggle: 'English',
    continueWatching: 'চালিয়ে যান',
    footerRights: 'সর্বস্বত্ব সংরক্ষিত।',
  },
} as const;

export type TranslationKey = keyof typeof translations.en;

export function t(lang: Language, key: TranslationKey): string {
  return translations[lang]?.[key] || translations.en[key];
}
