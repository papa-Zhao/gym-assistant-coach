import { getDataShare, setDataShare } from "../src/coach/data-share-repo";
import type { Db } from "../src/users/repo";

const missing = "00000000-0000-4000-8000-000000000000";
export async function displayedBinding(db: Db, student: string) {
  return (
    (await getDataShare(db, student)).coach?.binding ?? {
      coachUserId: missing,
      bindingVersion: missing,
    }
  );
}
export async function shareWithCurrentCoach(
  db: Db,
  student: string,
  granted: boolean,
  now: Date,
) {
  return setDataShare(
    db,
    student,
    granted,
    now,
    await displayedBinding(db, student),
  );
}
