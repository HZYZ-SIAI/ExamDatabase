import { reactive } from 'vue';
import { api } from '@/api/client';
import type { KnowledgeTagListing, MajorCategoryView, MinorCategoryView } from '@/api/types';
import { errorMessage } from '@/utils/format';

export const knowledgeStore = reactive({
  listing: null as KnowledgeTagListing | null,
  loading: false,
  loaded: false,
  error: '',
  revision: 0,
});

let forceQueued = false;

export async function loadKnowledge(force = false): Promise<void> {
  if (force) forceQueued = true;
  if (knowledgeStore.loading) return;
  if (!forceQueued && knowledgeStore.loaded) return;
  forceQueued = false;
  knowledgeStore.loading = true;
  try {
    const listing = await api.getKnowledgeTags();
    knowledgeStore.listing = listing;
    knowledgeStore.loaded = true;
    knowledgeStore.error = '';
    knowledgeStore.revision += 1;
  } catch (error) {
    knowledgeStore.error = errorMessage(error);
  } finally {
    knowledgeStore.loading = false;
    if (forceQueued) void loadKnowledge(true);
  }
}

export function allMajors(): MajorCategoryView[] {
  const subjects = knowledgeStore.listing?.subjects ?? [];
  return subjects.flatMap((item) => item.majors);
}

export function findMajor(majorId: number): MajorCategoryView | null {
  return allMajors().find((major) => major.id === majorId) ?? null;
}

export function findMinor(minorId: number): { major: MajorCategoryView; minor: MinorCategoryView } | null {
  for (const major of allMajors()) {
    const minor = major.minors.find((item) => item.id === minorId);
    if (minor) return { major, minor };
  }
  return null;
}

export function findMajorSubject(majorId: number): string | null {
  return findMajor(majorId)?.subject ?? null;
}
