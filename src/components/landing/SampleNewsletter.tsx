import { Link } from "react-router-dom";
import { IssueView } from "@/components/issue/IssueView";
import { useLatestIssue } from "@/hooks/useNewsletters";
import { SAMPLE_ISSUE } from "@/lib/sample-issue";
import { Button } from "@/components/ui/button";
import { ArrowRight } from "lucide-react";

export const SampleNewsletter = () => {
  const { data: latest } = useLatestIssue();
  const isReal = Boolean(latest);
  const content = latest?.parsed ?? SAMPLE_ISSUE;
  const issueNumber = latest?.issue_number ?? 1;
  const date = latest ? new Date(latest.sent_at ?? latest.created_at) : new Date();

  return (
    <section className="py-16 md:py-24 border-b-2 border-foreground bg-secondary">
      <div className="container max-w-3xl mx-auto px-4">
        <div className="mb-10">
          <p className="text-sm font-semibold text-accent-ink mb-2">
            {isReal ? `This morning's issue, No. ${issueNumber}` : "What an issue looks like"}
          </p>
          <h2 className="text-3xl md:text-4xl font-extrabold tracking-tight leading-tight">
            {isReal ? latest!.subject : "Six minutes. Every section earns its place."}
          </h2>
          {!isReal && (
            <p className="font-serif text-muted-foreground mt-3 leading-relaxed">
              Firms, targets and figures below are illustrative. The format, the length and the voice are exactly what lands in your inbox.
            </p>
          )}
        </div>

        {/* The top of the issue, as it landed. The rest is one click away so the page stays short. */}
        <div className="relative max-h-[880px] overflow-hidden border-b-2 border-foreground">
          <IssueView content={content} issueNumber={issueNumber} date={date} />
          <div className="pointer-events-none absolute inset-x-0 bottom-0 h-40 bg-gradient-to-t from-secondary to-transparent" />
        </div>
        {isReal && (
          <p className="mt-5 text-center">
            <a href={`/archive/${latest!.slug ?? latest!.id}`} className="inline-block border-2 border-foreground bg-foreground px-6 py-3 font-bold text-background hover:bg-background hover:text-foreground transition-colors">Read the full issue</a>
          </p>
        )}

        <div className="mt-8 flex flex-col sm:flex-row items-center justify-between gap-4">
          <p className="text-sm text-muted-foreground">
            {isReal ? "Every issue is archived and shareable." : "First real issues land in the archive as they go out."}
          </p>
          <Link to="/archive">
            <Button variant="outline">Browse the archive<ArrowRight className="h-4 w-4 ml-2" /></Button>
          </Link>
        </div>
      </div>
    </section>
  );
};
