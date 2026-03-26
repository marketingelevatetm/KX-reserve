# Design System Document

## 1. Overview & Creative North Star: "The Charcoal Hearth"

This design system is built to capture the raw, high-energy essence of Pakistani street food—specifically the intersection of flickering orange flames and the deep, textured matte of charcoal. We are moving away from the "generic food app" template. Instead, we are adopting an **Editorial Brutalism** approach.

**The Creative North Star: "The Charcoal Hearth"**
Our interface should feel like a premium night market: dark, atmospheric, and punctuated by intense heat. We break the grid through intentional asymmetry, using large-scale typography that "bleeds" off containers and overlapping imagery that mimics the layered, chaotic energy of a street kitchen. The experience is not just functional; it is sensory.

---

## 2. Colors: Tonal Depth & Ember Highlights

Our palette is anchored in a dark-mode-first philosophy. We use charcoal tones to create depth and vibrant oranges to simulate fire.

### The "No-Line" Rule
**Borders are prohibited for sectioning.** To separate content, use background shifts. A `surface-container-low` (#1c1b1b) section should sit on a `surface` (#131313) background to define boundaries. The eye should perceive change through value, not outlines.

### Surface Hierarchy & Nesting
Treat the UI as physical layers of slate and glass:
*   **Base:** `surface` (#131313)
*   **Layer 1:** `surface-container-low` (#1c1b1b) for large content blocks.
*   **Layer 2:** `surface-container-high` (#2a2a2a) for elevated cards or interactive modules.
*   **Layer 3:** `surface-container-highest` (#353534) for top-level floating elements.

### The "Glass & Gradient" Rule
To elevate the "premium" feel, use **Glassmorphism** for floating headers or navigation bars. Use `surface` colors at 70% opacity with a `24px` backdrop-blur. 

### Signature Textures
Main CTAs and Hero backgrounds must not be flat. Use a subtle linear gradient:
*   **Direction:** 135 degrees
*   **From:** `primary_container` (#ff562b)
*   **To:** `primary` (#ffb4a2) at 80% opacity.
This provides a "glow" effect, mimicking the heat of a grill.

---

## 3. Typography: The Bold Voice

We pair the aggressive, industrial nature of **Space Grotesk** with the refined, legible **Manrope**.

*   **Display & Headlines (Space Grotesk):** Use `display-lg` (3.5rem) for hero moments. This should be tight-tracked (-2%) and bold. It conveys the "Authentic & Bold" personality. Use uppercase for `headline-sm` to create an editorial, "poster-like" feel.
*   **Body & Labels (Manrope):** All functional text uses Manrope. It provides the "Premium" balance to the raw headlines. Use `body-lg` (1rem) for descriptions to ensure high readability against dark backgrounds.
*   **Hierarchy Tip:** Contrast a `display-md` headline in `on_surface` white with a `label-md` category tag in `primary` orange. This high-contrast pairing is the signature of this design system.

---

## 4. Elevation & Depth: Tonal Layering

Traditional drop shadows are too "software-standard." We use light and atmospheric depth.

*   **The Layering Principle:** Depth is achieved by "stacking." A `surface-container-lowest` card placed on a `surface-container-low` section creates a natural "recessed" look.
*   **Ambient Shadows:** If an element must float (e.g., a "Cart" button), use an extra-diffused shadow: `box-shadow: 0 20px 40px rgba(0, 0, 0, 0.4);`. The shadow should feel like a soft glow of darkness, not a hard edge.
*   **The "Ghost Border" Fallback:** If accessibility requires a border, use `outline_variant` at **15% opacity**. Never use 100% opaque lines.
*   **Heat Glow:** For high-priority elements, replace a shadow with a subtle outer glow using `primary` at 10% opacity.

---

## 5. Components: Forged Elements

### Buttons
*   **Primary:** High-energy orange (`primary_container`). Use `rounded-sm` (0.125rem) to maintain the "Modern/Bold" aesthetic. No fully rounded pills unless they are "Action Chips."
*   **Secondary:** `surface-variant` with `on_surface` text. These should blend into the charcoal background until hovered.
*   **State:** On hover, primary buttons should "glow"—increase the brightness of the orange gradient.

### Cards & Lists
*   **Strict Rule:** No divider lines. Use `8px` of vertical white space (Spacing Scale `2`) or a background shift to `surface-container-lowest` to separate items.
*   **Layout:** Image-heavy. For food items, use large, high-contrast photography that bleeds to the edge of the card.

### Inputs & Fields
*   **Style:** Minimalist. Use a `surface-container-high` background with a `ghost border` bottom-only. Focus states should transition the bottom border to `primary` orange.

### Menu Navigation (Signature Component)
*   Instead of a standard bottom bar, use an asymmetrical floating dock with a `backdrop-blur` glass effect. Position it slightly off-center to break the "template" feel.

---

## 6. Do's and Don'ts

### Do
*   **DO** use extreme scale. Make headlines very large and body text clean and compact.
*   **DO** embrace the dark. Use `surface-container-lowest` to create "pits" of depth for secondary information.
*   **DO** use "Orange" as heat. It should only appear where there is action or intense focus.

### Don'ts
*   **DON'T** use 1px solid borders. It cheapens the "Editorial" look.
*   **DON'T** use pure white (#ffffff) for body text. Use `on_surface` (#e5e2e1) to reduce eye strain and maintain the atmospheric vibe.
*   **DON'T** use standard "Material" rounded corners. Stick to the `sm` (2px) or `none` (0px) scale for a more custom, architectural feel.