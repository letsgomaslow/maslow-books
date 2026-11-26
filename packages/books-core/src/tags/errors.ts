export type TagErrorCode =
  /** Another tag in the same group (or another group) already has this name, compared case-insensitively. */
  | "TAG_EXISTS"
  /** The tag is on a line: disable it instead. */
  | "TAG_IN_USE"
  /** The group still has tags (enabled or not). */
  | "TAG_GROUP_NOT_EMPTY"
  /** A disabled tag can't be added to a transaction (it can still be removed). */
  | "TAG_DISABLED"
  /** A tag to add or remove isn't one of the company's. */
  | "UNKNOWN_TAG"
  /** A name that is empty or longer than 60 characters once trimmed. */
  | "INVALID_NAME";

/** A tag or tag-group change the books refuse. Messages never carry ids or names. */
export class TagError extends Error {
  readonly code: TagErrorCode;
  constructor(code: TagErrorCode, message: string) {
    super(message);
    this.name = "TagError";
    this.code = code;
  }
}
