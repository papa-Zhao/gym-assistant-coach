import type {
  CoachBinding,
  Comment,
  CommentThread,
  StudentCommentsInbox,
  StudentNotesResponse,
} from "@gac/shared";
import { apiFetch } from "./api";

/** A record that can carry a comment thread. */
export type RecordKind = "meal" | "session";

const segment = (kind: RecordKind) => (kind === "meal" ? "meals" : "sessions");

const post = (path: string, body: string, binding?: CoachBinding) =>
  apiFetch<Comment>(path, {
    method: "POST",
    body: JSON.stringify({ body, binding }),
  });

// Coach side. 404 `not_found` when the student is no longer linked; a record
// thread also answers 403 `not_allowed` when the student stopped sharing.

const coachPath = (studentId: string) =>
  `/coach/students/${encodeURIComponent(studentId)}`;

const coachRecordPath = (studentId: string, kind: RecordKind, id: string) =>
  `${coachPath(studentId)}/comments/${segment(kind)}/${encodeURIComponent(id)}`;

/** The coach's notes on the student; reading marks the student's as read. */
export const getStudentNotes = (studentId: string) =>
  apiFetch<CommentThread>(`${coachPath(studentId)}/notes`);

export const addStudentNote = (studentId: string, body: string) =>
  post(`${coachPath(studentId)}/notes`, body);

/** One meal's or session's thread; reading marks the student's as read. */
export const getCoachRecordThread = (
  studentId: string,
  kind: RecordKind,
  id: string,
) => apiFetch<CommentThread>(coachRecordPath(studentId, kind, id));

export const addCoachRecordComment = (
  studentId: string,
  kind: RecordKind,
  id: string,
  body: string,
) => post(coachRecordPath(studentId, kind, id), body);

/** Deletes one of the coach's own comments, notes or record. */
export const deleteCoachComment = (studentId: string, commentId: string) =>
  apiFetch<void>(
    `${coachPath(studentId)}/comments/${encodeURIComponent(commentId)}`,
    { method: "DELETE" },
  );

// Student side. Writing answers 403 `not_allowed` without the current
// coach's link (notes) or grant (records).

/** Unread counts and every record thread with a comment. */
export const getCommentsInbox = () =>
  apiFetch<StudentCommentsInbox>("/comments");

/** The notes grouped by coach, current coach first; marks them read. */
export const getMyNotes = () =>
  apiFetch<StudentNotesResponse>("/comments/notes");

export const addMyNote = (body: string, binding?: CoachBinding) =>
  post("/comments/notes", body, binding);

const myRecordPath = (kind: RecordKind, id: string) =>
  `/comments/${segment(kind)}/${encodeURIComponent(id)}`;

/** Every coach's comments on one of the student's records; marks them read. */
export const getMyRecordThread = (kind: RecordKind, id: string) =>
  apiFetch<CommentThread>(myRecordPath(kind, id));

export const addMyRecordComment = (
  kind: RecordKind,
  id: string,
  body: string,
  binding?: CoachBinding,
) => post(myRecordPath(kind, id), body, binding);

/** Deletes one of the student's own comments; needs no link. */
export const deleteMyComment = (commentId: string) =>
  apiFetch<void>(`/comments/${encodeURIComponent(commentId)}`, {
    method: "DELETE",
  });
