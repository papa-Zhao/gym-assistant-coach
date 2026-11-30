ALTER TABLE "meal_items" ADD COLUMN "quantity" numeric(7, 2);--> statement-breakpoint
ALTER TABLE "meal_items" ADD COLUMN "unit" text;--> statement-breakpoint
UPDATE "meal_items" SET "quantity" = "grams", "unit" = 'g';--> statement-breakpoint
ALTER TABLE "meal_items" ALTER COLUMN "quantity" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "meal_items" ALTER COLUMN "unit" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "meal_items" ADD CONSTRAINT "meal_items_unit_check" CHECK ("unit" in ('份', '個', '顆', '片', '碗', '杯', '盒', '包', '瓶', '條', '塊', '匙', 'g', 'ml'));--> statement-breakpoint
ALTER TABLE "meal_items" ADD CONSTRAINT "meal_items_quantity_check" CHECK ("quantity" between 0.25 and 2000);--> statement-breakpoint
ALTER TABLE "meal_items" ALTER COLUMN "grams" DROP NOT NULL;
