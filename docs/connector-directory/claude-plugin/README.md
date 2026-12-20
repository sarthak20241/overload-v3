# Overload

Overload is a workout and food tracker with an AI coach, Drona. This plugin
connects Claude to your Overload account, so you can ask about your own
training and eating, log as you go, and plan your training from a
conversation.

## What you can do

Ask how much protein you had today, how your bench press moved over the last
two months, or which muscles you trained least this week. Say "log 2 eggs and
toast for breakfast" or "log my push day: bench 3x8 at 80 kg" and it lands in
your Overload diary, the same as logging in the app.

- Read your goals, calorie and macro targets
- Read any day of food, or daily totals over a range
- Read your workouts, sets, lift history and weekly volume per muscle
- Read your body weight trend
- Read your Goal & Plan, your coach's weekly insights and the facts it keeps
  about your training
- Log, change and remove food lines
- Log, change and remove workouts logged from Claude
- Save a new routine, and create, change, end or remove a training program,
  always after you say yes

## What's inside

- **Overload connector** (`.mcp.json`): the Overload MCP server at
  `https://mcp.tryoverload.app`, the same server as the Overload connector in
  Claude's directory. You add it from the plugin's Connectors tab and sign in
  with your Overload account.
- **food-and-training skill**: tells Claude which Overload tool to use for
  each question, to ask before any change to your plan or any delete, and to
  leave medical questions to a doctor.

## Getting started

1. Add the plugin, then connect Overload from its Connectors tab.
2. Sign in with your Overload account. Using Overload from Claude needs an
   Overload Connect or Pro plan.
3. Try "How much protein have I had today?" or "Log 2 boiled eggs and a banana
   for breakfast".

Setup help: https://tryoverload.app/chatgpt-claude

## Data

The plugin runs no code of its own. Claude sends your requests to your
Overload account through `https://mcp.tryoverload.app`, after you sign in with
OAuth. Claude sees only your own Overload data: profile and targets, food
diary, workouts, body weight, plan and coach notes. What you log from Claude is
saved to your Overload account like anything you log in the app. Overload's
privacy policy: https://tryoverload.app/privacy.html

## Support

hello@tryoverload.app
