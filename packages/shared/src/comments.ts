import type { CoachBinding } from "./coach";

// Coach/student comments on records (a meal or a finished session) and notes.

export const COMMENT_LIMITS = { bodyMax: 1000, threadMax: 200 } as const;

export type CommentTarget =
  | { kind: "meal"; id: string }
  | { kind: "session"; id: string }
  | { kind: "notes" };

export interface Comment {
  id: string;
  author: "coach" | "student";
  coachName: string;
  body: string;
  createdAt: string; // ISO
  /** The viewer wrote it, so the viewer may delete it. */
  mine: boolean;
}

export interface CommentThread {
  binding?: CoachBinding;
  comments: Comment[];
  /** The viewer may add to this thread now. */
  canReply: boolean;
}

/** Student view of the notes: one group per coach, current coach first. */
export interface StudentNotesResponse {
  groups: { coachName: string; current: boolean; thread: CommentThread }[];
}

export interface ThreadSummary {
  count: number;
  unread: number;
}

/** Keyed by meal id or session id; records without comments are absent. */
export type ThreadSummaries = Record<string, ThreadSummary>;

export interface StudentCommentsInbox {
  unread: number;
  notesUnread: number;
  /** Record threads with any comment, newest activity first. */
  records: {
    kind: "meal" | "session";
    id: string;
    /** `2026-12-02` */
    date: string;
    /** Meal type label or template name. */
    title: string;
    count: number;
    unread: number;
  }[];
}

export interface CommentInput {
  body: string;
}
