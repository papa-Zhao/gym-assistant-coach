-- Preserve the recorded meal and nutrition while detaching foreign catalog items.
UPDATE meal_items AS item
SET food_id = NULL
FROM meals AS meal, foods AS food
WHERE item.meal_id = meal.id
  AND item.food_id = food.id
  AND food.owner_user_id <> meal.user_id;
