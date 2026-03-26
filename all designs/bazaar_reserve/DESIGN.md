# Design System Document: KarachiXpress Reserve

## 1. Overview & Creative North Star: "The Charcoal Hearth"

This design system is built to bridge the raw, visceral energy of Karachi’s street food culture with the sophisticated precision of a premium reservation boutique. Our Creative North Star is **"The Charcoal Hearth"**—a visual metaphor where the warmth of the fire (Deep Orange and Tertiary Blue) meets the structural strength of the grill (Deep Charcoal and Geometric Layouts).

We move beyond the "standard app" aesthetic by embracing an **Editorial Brutalism**. This means high-contrast typography scales, intentional asymmetry, and a rejection of traditional UI "containers" in favor of tonal depth. We don't just display information; we curate a digital dining invitation.

---

### 2. Colors & Tonal Depth

The palette is rooted in the earth and the flame. We use a deep, dark base to allow our accent colors to "glow" like embers.

*   **Primary Foundation:** Use `neutral_color_hex` (#8c716a) for the vast majority of backgrounds. It provides the "charcoal" canvas.
*   **The Orange Core:** Use `primary_color_hex` (#fb3e02) for meaningful brand moments and high-visibility interactive elements.
*   **The Accent Glow:** `secondary_color_hex` (#cb4f2f) should be used sparingly as a "Pop Orange" to draw the eye to primary CTAs or special status indicators (e.g., "Table Available").
*   **The Tertiary Softness:** `tertiary_color_hex` (#008af9) acts as our "fine paper" element, softening the harshness of the dark mode.

#### The "No-Line" Rule
To achieve a high-end editorial feel, **1px solid borders are prohibited for sectioning.** We define boundaries through:
1.  **Background Shifts:** A `surface_container_low` section sitting against a `surface` background.
2.  **Negative Space:** Using the `spacing-3` token to create distinct content groups.

#### Surface Hierarchy & Nesting
Treat the UI as physical layers. An element's importance is defined by its "lift":
*   **Base:** `surface`
*   **Sectioning:** `surface_container_low`
*   **Cards/Elements:** `surface_container` or `surface_container_high`
*   **Floating/Modals:** `surface_bright` with a backdrop blur.

#### The "Glass & Gradient" Rule
For reservation overlays or floating headers, use Glassmorphism. Apply `surface_container` with a 70% opacity and a 20px backdrop blur. For main CTAs, use a subtle vertical gradient from `primary` to `primary_container` to give buttons a "tangible" weighted feel.

---

### 3. Typography: Bold Authority

Our typography is the primary driver of the brand's "Street Food Modern" personality. It’s loud where it needs to be and silent where it matters.

*   **Display & Headlines:** We use `spaceGrotesk` (Display and Headline scales). These should be styled with tight letter-spacing (-0.02em) to mimic the condensed, bold feel of vintage Pakistani cinema posters and street signs.
*   **Titles & Body:** We use `inter`. It is clean, legible, and provides the "Digital" half of our identity. 
*   **Hierarchy Strategy:** Pair a `display-lg` headline with a `body-md` description. The extreme contrast in scale creates a signature editorial look that feels custom-designed.

---

### 4. Elevation & Depth: Tonal Layering

We eschew traditional drop shadows for **Tonal Layering**.

*   **The Layering Principle:** Depth is achieved by "stacking." A search bar shouldn't have a shadow; it should be a `surface_container_highest` shape resting on a `surface_container_low` header.
*   **Ambient Shadows:** If a floating element (like a Date Picker) requires a shadow, use a 32px blur at 6% opacity using a tinted shadow color derived from `on_background`. It should feel like an "ambient glow" rather than a "drop shadow."
*   **The "Ghost Border" Fallback:** For input fields or cards that require high accessibility, use a **Ghost Border**. Apply the `outline_variant` token at **15% opacity**. This provides a guide for the eye without cluttering the visual field.

---

### 5. Components

#### Buttons
*   **Primary:** Background `primary_color_hex`, Text `on_primary`. Shape `roundedness-2`.
*   **Secondary (Orange):** Background `secondary_color_hex`, Text `on_secondary`. Use for "Book Now" actions.
*   **Tertiary:** No background. `title-sm` typography in `primary_color_hex` with a `spacing-1` underline.

#### Cards & Lists
*   **The Card Rule:** Never use dividers. Separate restaurant listings using `surface_container_low` backgrounds and `spacing-3` vertical margins. 
*   **Interactive State:** On hover, a card should shift from `surface_container_low` to `surface_container_high`. No movement, just a tonal "glow."

#### Input Fields
*   **Style:** Minimalist. `surface_container_highest` background with a `roundedness-2` corner. 
*   **Focus State:** A "Ghost Border" of `primary_color_hex` at 40% opacity. 

#### Signature Component: The "Flame Chip"
For food categories (e.g., "Karahi," "Tandoor"), use selection chips with a `surface_container_highest` background. When selected, the chip fills with `secondary_color_hex` (Pop Orange) and the text switches to `on_secondary`.

---

### 6. Do's and Don'ts

#### Do
*   **Do** use asymmetrical margins. Offsetting a headline by `spacing-4` can break the "template" feel.
*   **Do** lean into dark mode. Ensure `on_surface` text provides high legibility against the `neutral_color_hex` background.
*   **Do** use the `roundedness-2` consistently. It is the geometric DNA of the system.

#### Don't
*   **Don't** use 100% opaque borders. It kills the "Charcoal Hearth" atmosphere.
*   **Don't** use standard "Material Design" blue or purple for links. Stick strictly to the `primary_color_hex` or `secondary_color_hex` tokens.
*   **Don't** crowd the layout. If in doubt, add `spacing-3`. High-end experiences require "breathing room."
*   **Don't** use circular buttons. Everything in this system is structured and geometric; stick to `roundedness-2`.

---
*End of Document*