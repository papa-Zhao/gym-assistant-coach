DROP TRIGGER "meal_items_quantity_from_grams_trg" ON "meal_items";--> statement-breakpoint
DROP FUNCTION "meal_items_quantity_from_grams"();--> statement-breakpoint
ALTER TABLE "meal_items" ALTER COLUMN "unit" DROP DEFAULT;
