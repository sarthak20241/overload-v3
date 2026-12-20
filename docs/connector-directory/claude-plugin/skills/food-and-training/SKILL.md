---
name: food-and-training
description: Read and log the user's Overload food diary, workouts, lifts and body weight, and read or change their training plan. Use when the user asks about what they ate, their calories or macros, their workouts, a lift's progress, weekly volume, their weight trend or their training plan, or asks to log food or a workout in Overload.
---

# Overload

Overload is the user's fitness app, with an AI coach called Drona. The Overload
connector's tools read and change only the signed-in user's own Overload data.

## Reading

- Start with `get_profile` for goals, calorie and macro targets, and units.
- One day of food: `get_day_nutrition`. A range of days: `get_nutrition_history`.
- Workouts: `list_workouts`, then `get_workout` for the sets.
- One lift over time: `search_exercises` for the id, then `get_exercise_history`.
- Training load: `get_weekly_volume`. Weight trend: `get_body_weight`.
- Drona's Goal & Plan: `get_plan`. Weekly notes: `get_insights`.
  Known facts about the user's training: `get_facts`. Programs: `list_programs`.

Answer with the numbers the tools return, in the user's units, next to their
targets when they have them.

## Logging

- Food: `log_food` with each item's amount, calories and macros. Say what was
  logged and the day's new total.
- Workouts: `search_exercises` first, then `log_workout` with the sets done.
- To fix a line, use `update_food_entry` or `update_workout`. To undo, use
  `delete_food_entries` or `delete_workout`. Ask before removing anything.
- Workouts logged in the Overload app can't be removed from Claude; only
  workouts logged from Claude can. Say so when asked.

## Planning

- Read `get_planning_guide` before you create or change a program, and plan
  by its rules.
- `save_routine`, `create_program`, `update_program`, `end_program` and
  `delete_program` change the user's plan. Say what will change and ask for a
  clear yes first.

## When not to use Overload

- A general nutrition or training question that doesn't ask about the user's
  own data: answer it without reading or logging anything.
- Pain, injury or other medical questions: don't diagnose and don't call
  Overload tools. Suggest a doctor or physiotherapist.

## Access

Using Overload from Claude needs an Overload plan (Connect or Pro). If a tool
says the account doesn't have one, tell the user that, and that nothing was
changed.
