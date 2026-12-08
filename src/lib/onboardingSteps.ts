/** URL slug for each onboarding step, in order: /onboarding/<slug>. Shared by server routes and the client flow. */
export const ONBOARDING_STEPS = ["look", "personality", "dream", "your-dubai", "home"] as const;
export type OnboardingStep = (typeof ONBOARDING_STEPS)[number];
/** The steps a new player goes through (the retention review, 2026-12-08): their look, their dream, where they live.
 *  Personality is picked for them (changeable later) and "Your Dubai" is shown bit by bit in the game; their URLs
 *  still work and move on to the next step. */
export const SHOWN_STEPS: readonly OnboardingStep[] = ["look", "dream", "home"];
