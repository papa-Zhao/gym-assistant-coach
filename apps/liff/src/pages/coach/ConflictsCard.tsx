import type { ConflictBooking } from "@gac/shared";
import { bookingLabel } from "./availabilityFormat";

interface ConflictsCardProps {
  title: string;
  conflicts: ConflictBooking[];
}

export function ConflictsCard({ title, conflicts }: ConflictsCardProps) {
  return (
    <div className="conflicts-card">
      <strong>{title}</strong>
      <ul>
        {conflicts.map((c) => (
          <li key={c.id}>{`${bookingLabel(c.startsAt)} ${c.studentName}`}</li>
        ))}
      </ul>
      <p className="muted">課程不會自動取消，需要的話請到行程頁處理</p>
    </div>
  );
}
