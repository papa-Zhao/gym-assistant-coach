ALTER TABLE "meal_items" ADD COLUMN "quantity" numeric(7, 2);--> statement-breakpoint
ALTER TABLE "meal_items" ADD COLUMN "unit" text DEFAULT 'g';--> statement-breakpoint
UPDATE "meal_items" SET "quantity" = "grams", "unit" = 'g';--> statement-breakpoint
-- Temporary (drop in PR 13.2): the migrate job runs before the new api is live,
-- and the old api still inserts meal_items with grams only. The unit default
-- and this trigger keep that insert shape working during the deploy window.
CREATE FUNCTION "meal_items_quantity_from_grams"() RETURNS trigger AS $$
BEGIN
  NEW.quantity := coalesce(NEW.quantity, NEW.grams);
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;--> statement-breakpoint
CREATE TRIGGER "meal_items_quantity_from_grams_trg" BEFORE INSERT ON "meal_items" FOR EACH ROW EXECUTE FUNCTION "meal_items_quantity_from_grams"();--> statement-breakpoint
ALTER TABLE "meal_items" ALTER COLUMN "quantity" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "meal_items" ALTER COLUMN "unit" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "meal_items" ADD CONSTRAINT "meal_items_unit_check" CHECK ("unit" in ('份', '個', '顆', '片', '碗', '杯', '盒', '包', '瓶', '條', '塊', '匙', 'g', 'ml'));--> statement-breakpoint
ALTER TABLE "meal_items" ADD CONSTRAINT "meal_items_quantity_check" CHECK ("quantity" between 0.25 and 2000);--> statement-breakpoint
ALTER TABLE "meal_items" ALTER COLUMN "grams" DROP NOT NULL;
