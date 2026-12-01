import type { ActivityLevel, Goal, Sex } from "@gac/shared";

// Profile field labels, shared by the student profile and the coach view.
export const SEX_LABELS: Record<Sex, string> = { male: "男", female: "女" };
export const ACTIVITY_LABELS: Record<ActivityLevel, string> = {
  sedentary: "久坐（幾乎不運動）",
  light: "輕度（每週 1–3 天）",
  moderate: "中等（每週 3–5 天）",
  active: "活躍（每週 6–7 天）",
  very_active: "非常活躍（體力工作或一天兩練）",
};
export const GOAL_LABELS: Record<Goal, string> = {
  cut: "減脂",
  maintain: "維持",
  bulk: "增肌",
};
