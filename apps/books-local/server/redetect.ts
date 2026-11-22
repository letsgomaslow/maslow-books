import { type BooksDb, detectCleanupTasks, localToday } from "@maslow/books-core";

/**
 * Re-runs cleanup-task detection (as of today) after a write to the books, so the task list, the nav badge and the
 * close checklist never show a problem already fixed or miss a new one. Called only after a write succeeded, so
 * the company is a working one (the mirror refuses writes before this point).
 */
export async function redetect(db: BooksDb, companyId: string): Promise<void> {
  await detectCleanupTasks(db, companyId, { asOf: localToday() });
}
