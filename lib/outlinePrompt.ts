/** Prompt for Gemini image models (Nano Banana) — body outline only, no scene. */
export const OUTLINE_IMAGE_PROMPT = `Edit this image of a person exercising.

Output requirements (strict):
• Subject: ONLY a single continuous black outline stroke of the body in the same pose, scale, and crop as the input. Silhouette / outer contour only—no inner anatomy lines, no face detail, no clothing texture.
• Interior of the body shape: solid white (#FFFFFF)—no gray, no hatching, no shading.
• Background: ENTIRE canvas must be flat pure white (#FFFFFF). Remove the gym, floor, walls, equipment, shadows, vignettes, gradients, paper texture, or any color other than white outside the black strokes.
• Do not add any new background elements. Do not leave transparent areas—use opaque white everywhere except the black outline pixels.
• The black outline must be solid black (#000000 or very near it), not dark gray or colored.
• Same aspect ratio and framing as the input. One flat illustration only—no 3D, no lighting effects.

The result must look like a simple black line drawing on a white sheet, identical style across frames.`;

/**
 * Shorter prompt for retries when the API returns IMAGE_OTHER / empty image
 * (long or strict prompts can increase failure rate).
 */
export const OUTLINE_IMAGE_PROMPT_SHORT = `Transform this image into a minimal line art: one black silhouette outline of the person in the same pose and crop, on a flat white background only. No room, no floor, no equipment, no shading—only black strokes on white (#FFFFFF). Same aspect ratio as the input.`;
