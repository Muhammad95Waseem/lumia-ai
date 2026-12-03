# Lumia UI kit

Plain React components with CSS Modules and the tokens in `styles/tokens.css`. No UI library, no
chart library. Named exports only, one component per file: `import { Button } from "@/components/ui/Button"`.

Rules for every component: tokens only (no raw hex), 44 px touch targets, a visible focus ring,
status is never colour alone, and `prefers-reduced-motion` is respected. Components that take
callbacks are used from client components; the ones that use hooks carry `"use client"` themselves.

Callback shapes the contract leaves open: `Checkbox`/`Switch` `onChange(checked: boolean)`,
`Select`/`Segmented` `onChange(value: string)`, `Tabs` `onChange(id: string)`.

## Button

```tsx
<Button variant="primary" leftIcon={<IconSend size={16} />} loading={saving} onClick={save}>
  Send
</Button>
```

Variants `primary | secondary | ghost | danger`, sizes `sm | md | lg`, plus optional `fullWidth`.
`loading` disables the button, sets `aria-busy` and shows a spinner. A disabled button is dashed and hatched.

## IconButton

```tsx
<IconButton label="Copy code" icon={<IconCopy />} onClick={copy} />
```

`label` becomes the `aria-label`. Default variant is `ghost`.

## Field, TextInput, Textarea

```tsx
<Field label="Email" hint="We never share it." error={emailError}>
  <TextInput
    type="email"
    autoComplete="email"
    value={email}
    onChange={(e) => setEmail(e.target.value)}
  />
</Field>
```

`Field` gives the single child its `id`, `aria-describedby`, `aria-invalid` and (for kit controls) `invalid`.
The error shows an icon and text in a tinted pill and is announced with `role="alert"`.

## Select

```tsx
<Select
  aria-label="Language"
  value={lang}
  onChange={setLang}
  options={[
    { value: "python", label: "Python" },
    { value: "cpp", label: "C++" },
  ]}
/>
```

## Checkbox, Switch

```tsx
<Checkbox checked={agree} onChange={setAgree} label="I accept the Terms" />
<Switch checked={dark} onChange={setDark} label="Dark theme" />
```

`Switch` is an `input[role=switch]`; the checked state also moves the thumb and shows a check.

## Chip, Badge

```tsx
<Chip tone="success"><IconCheck size={14} /> Passed</Chip>
<Chip tone="sun" onRemove={() => remove(id)}>Python</Chip>
<Badge tone="sun">3</Badge>
```

Tones `neutral | sun | success | warning | danger`. Put an icon or text in a status chip.

## ProgressBar, ProgressRing

```tsx
<ProgressBar value={42} label="Course progress" />
<ProgressBar value={80} tone="ink" label="Subject progress" />
<ProgressRing value={72} size={180} />
<ProgressRing value={72}><span>18/25</span></ProgressRing>
```

Values are clamped to 0–100. The bar prints its percentage inside the fill, or beside it under 18 %.

## Card

```tsx
<Card as="section" padding="lg" interactive>
  <h2>Tutor Insights</h2>
</Card>
```

## Modal

```tsx
<Modal
  open={open}
  title="Profile"
  onClose={() => setOpen(false)}
  footer={<Button variant="primary">Save</Button>}
>
  …content…
</Modal>
```

Focus trap, Esc, focus returns to the opener, scroll locked. Optional `initialFocusRef` chooses the first focus.
`dismissible={false}` removes the Close button and ignores the overlay, for a dialog that must be answered.

## ConfirmDialog

```tsx
<ConfirmDialog
  open={open}
  tone="danger"
  title="Delete chat?"
  message="This cannot be undone."
  confirmLabel="Delete"
  requireText="DELETE"
  onConfirm={remove}
  onCancel={() => setOpen(false)}
/>
```

Danger dialogs start on Cancel. With `requireText`, Confirm stays disabled until the text matches. `onConfirm` may be async.

## Tabs

```tsx
<Tabs tabs={[{ id: "a", label: "Tests" }, { id: "b", label: "Output" }]} value={tab} onChange={setTab} />
<div role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`}>…</div>
```

Arrow keys, Home and End move between tabs.

## Segmented

```tsx
<Segmented
  aria-label="Difficulty"
  value={d}
  onChange={setD}
  options={[
    { value: "easy", label: "Easy" },
    { value: "hard", label: "Hard" },
  ]}
/>
```

## Table

```tsx
<Table
  columns={[
    { key: "name", header: "Name" },
    { key: "score", header: "Score", render: (r) => `${r.score}%` },
  ]}
  rows={rows}
  rowKey={(r) => r.id}
  empty={<EmptyState title="No results yet" />}
/>
```

## Skeleton, Spinner

```tsx
<div aria-busy="true"><Skeleton height={20} width="60%" /></div>
<Spinner size={24} />
```

## EmptyState

```tsx
<EmptyState
  title="No reminders"
  message="Add one to see it here."
  action={<Button variant="primary">Add reminder</Button>}
/>
```

## ErrorState

```tsx
<ErrorState error={error} onRetry={reload} />
```

Reads `ApiError.status`. Server text is shown for 4xx only; 5xx shows a generic message and the request id.

## Tooltip

```tsx
<Tooltip text="Course can’t be combined with Code or Quiz.">
  <button type="button" disabled>
    Course
  </button>
</Tooltip>
```

Shows on hover and focus, hides on Esc. A disabled button cannot take focus, so wrap a focusable element when the tip matters to keyboard users.

## Avatar

```tsx
<Avatar name="Aisha Khan" size={44} />
```

## Toaster and toast()

```tsx
// once, in the shell
<Toaster />;
// anywhere on the client
toast("success", "Profile saved.");
```

Errors are announced assertively; info and success politely. They close on their own and have a Dismiss button.

## PageHeader

```tsx
<PageHeader
  title="Quiz"
  subtitle="Practice with feedback."
  actions={<Button variant="primary">New quiz</Button>}
/>
```

## LimitNotice

```tsx
{
  error instanceof ApiError && error.code === "rate_limited" ? <LimitNotice error={error} /> : null;
}
```

Shows "resets at <local time>" from `details.resets_at`, or "Try again later." when it is absent.

## Icons

```tsx
import { IconSend } from "@/components/ui/icons";
<IconSend size={16} title="Send" />;
```

The 33 contract icons, Lucide at stroke 1.75. Decorative unless `title` is given.
