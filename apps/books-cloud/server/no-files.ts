import type { FileStore } from "@maslow/books-core";
import { ApiError } from "@maslow/books-local/server/errors.ts";

const refuse = async (): Promise<never> => {
  throw new ApiError(503, "FILES_NOT_AVAILABLE", "Files can't be stored or opened here yet.");
};

/** The hosted app's file store until it has a real one: it must never write to the server's own disk. */
export const noFiles: FileStore = { put: refuse, read: refuse, pathFor: refuse };
