import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export interface Faq {
  q: string;
  a: string;
}

function FaqSection({ faqs }: { faqs: Faq[] }) {
  return (
    <section className="mx-auto mt-20 max-w-3xl">
      <h2 className="font-display text-2xl font-bold tracking-tight">
        Frequently asked <span className="gradient-text">questions</span>
      </h2>
      <dl className="mt-6 space-y-3">
        {faqs.map((faq) => (
          <div key={faq.q} className="glass rounded-2xl p-5">
            <dt className="font-medium">{faq.q}</dt>
            <dd className="mt-2 text-sm leading-relaxed text-muted-foreground">
              {faq.a}
            </dd>
          </div>
        ))}
      </dl>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: JSON.stringify({
            "@context": "https://schema.org",
            "@type": "FAQPage",
            mainEntity: faqs.map((f) => ({
              "@type": "Question",
              name: f.q,
              acceptedAnswer: { "@type": "Answer", text: f.a },
            })),
          }),
        }}
      />
    </section>
  );
}

/**
 * A tool's landing page: title and intro, the tool, then the FAQ (with FAQPage structured data).
 * `variant="editor"` gives the tool the full page width (the video editor lays itself out edge to
 * edge) while the title and FAQ keep the page's column; both hide while a video is open
 * (`data-editor-page-extra`, see `use-full-screen-editor.ts`), so the editor fits the screen.
 */
export function ToolPage({
  title,
  description,
  children,
  faqs,
  variant = "default",
}: {
  title: string;
  description: string;
  children: ReactNode;
  faqs?: Faq[];
  variant?: "default" | "editor";
}) {
  // Render the last word of the title with the gradient treatment.
  const words = title.split(" ");
  const last = words.pop();
  const editor = variant === "editor";
  const hasFaqs = faqs !== undefined && faqs.length > 0;

  const intro = (
    <header className={cn("max-w-2xl animate-fade-up", !editor && "mb-8")}>
      <h1 className="font-display text-3xl font-bold tracking-tight sm:text-4xl">
        {words.join(" ")} <span className="gradient-text">{last}</span>
      </h1>
      <p className="mt-3 text-pretty leading-relaxed text-muted-foreground">
        {description}
      </p>
    </header>
  );

  if (editor) {
    return (
      <div className="relative overflow-hidden">
        {/* The backdrop would show through the open editor's see-through panels: it hides with the intro. */}
        <div data-editor-page-extra className="bg-glow pointer-events-none absolute inset-x-0 top-0 h-[320px] opacity-70" />
        <div data-editor-page-extra className="bg-grid pointer-events-none absolute inset-x-0 top-0 h-[320px]" />

        <div data-editor-page-extra className="relative mx-auto max-w-6xl px-4 pt-10 sm:pt-14">
          {intro}
        </div>
        <div className="relative">{children}</div>
        {hasFaqs && (
          <div data-editor-page-extra className="relative mx-auto max-w-6xl px-4 pb-10 sm:pb-14">
            <FaqSection faqs={faqs} />
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="relative overflow-hidden">
      <div className="bg-glow pointer-events-none absolute inset-x-0 top-0 h-[320px] opacity-70" />
      <div className="bg-grid pointer-events-none absolute inset-x-0 top-0 h-[320px]" />

      <div className="relative mx-auto max-w-6xl px-4 py-10 sm:py-14">
        {intro}

        {children}

        {hasFaqs && <FaqSection faqs={faqs} />}
      </div>
    </div>
  );
}
