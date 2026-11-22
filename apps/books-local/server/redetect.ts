import { type BooksDb, detectCleanupTasks, localToday } from "@maslow/books-core";

/**
 * Re-runs cleanup-task detection (as of today) after a write to the books, so the task list, the nav badge and the
 * close checklist never show a problem already fixed or miss a new one. Called only after a write succeeded, so
 * the company is a working one (the mirror refuses writes before this point). A detection failure is logged, not
 * thrown: the write is already committed, and answering 500 would invite a retry that posts it twice. The next
 * checklist or re-check detects again.
 */
export async function redetect(db: BooksDb, companyId: string): Promise<void> {
  try {
    await detectCleanupTasks(db, companyId, { asOf: localToday() });
  } catch (e) {
    console.error("books: cleanup-task detection after a write failed", e);
  }
}
