import type { ReactNode } from "react";
import Link from "next/link";
import { BookOpen, Info } from "lucide-react";
import { manualGroups } from "../lib/manualNav";

/* A button, menu or field name exactly as it appears on screen. */
function Ui({ children }: { children: ReactNode }) {
  return (
    <span className="rounded-md border border-white/10 bg-white/[0.06] px-1.5 py-0.5 text-[0.85em] font-medium text-white whitespace-normal">
      {children}
    </span>
  );
}

function Section({
  id,
  title,
  intro,
  children,
}: {
  id: string;
  title: string;
  intro?: string;
  children: ReactNode;
}) {
  return (
    <section id={id} className="scroll-mt-28 py-8 sm:py-10 border-t border-white/10">
      <h2 className="text-xl sm:text-2xl font-semibold text-white">{title}</h2>
      {intro && <p className="mt-2 text-gray-400 leading-relaxed">{intro}</p>}
      <div className="mt-5 space-y-5 text-gray-300 leading-relaxed">{children}</div>
    </section>
  );
}

function Sub({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div>
      <h3 className="text-base sm:text-lg font-semibold text-white">{title}</h3>
      <div className="mt-2 space-y-3 text-gray-300 leading-relaxed">{children}</div>
    </div>
  );
}

function Steps({ items }: { items: ReactNode[] }) {
  return (
    <ol className="space-y-2.5">
      {items.map((item, i) => (
        <li
          key={i}
          className="flex gap-3 rounded-xl border border-white/10 bg-white/[0.03] p-3.5"
        >
          <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-[#B19EEF]/30 bg-[#B19EEF]/15 text-xs font-semibold text-[#B19EEF]">
            {i + 1}
          </span>
          <div className="min-w-0 break-words">{item}</div>
        </li>
      ))}
    </ol>
  );
}

function Bullets({ items }: { items: ReactNode[] }) {
  return (
    <ul className="space-y-2 pl-5 list-disc marker:text-[#B19EEF]">
      {items.map((item, i) => (
        <li key={i} className="break-words">
          {item}
        </li>
      ))}
    </ul>
  );
}

function Note({ children }: { children: ReactNode }) {
  return (
    <div className="flex gap-3 rounded-xl border border-[#B19EEF]/25 bg-[#B19EEF]/[0.07] p-4">
      <Info size={18} className="mt-0.5 shrink-0 text-[#B19EEF]" aria-hidden="true" />
      <div className="min-w-0 break-words text-sm text-gray-200">{children}</div>
    </div>
  );
}

function RoleCard({
  name,
  summary,
  can,
  cannot,
}: {
  name: string;
  summary: string;
  can: string[];
  cannot: string[];
}) {
  return (
    <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-5">
      <h3 className="text-lg font-semibold text-white">{name}</h3>
      <p className="mt-1 text-sm text-gray-400">{summary}</p>
      <p className="mt-4 text-xs font-semibold uppercase tracking-wider text-emerald-300">Can</p>
      <ul className="mt-1.5 space-y-1.5 text-sm">
        {can.map((c) => (
          <li key={c}>{c}</li>
        ))}
      </ul>
      <p className="mt-4 text-xs font-semibold uppercase tracking-wider text-amber-300">Cannot</p>
      <ul className="mt-1.5 space-y-1.5 text-sm">
        {cannot.map((c) => (
          <li key={c}>{c}</li>
        ))}
      </ul>
    </div>
  );
}

const faqs: Array<{ q: string; a: string }> = [
  {
    q: "Does a scan change anything on my website?",
    a: "No. The scanner only reads: it opens a connection, asks for the home page, and looks up DNS records. Checking for open network ports happens only for domains you have verified, and only for assets whose address sits under that domain.",
  },
  {
    q: "Why did I get a lower maturity score than I claimed?",
    a: "A claim of 3 or higher needs proof. Without fresh, non-rejected evidence or a clean scan, the score used is 2.5 and the control is marked Unverified. A claim of 4 or higher is held at 2.0 when a scan found a serious problem on an important asset. Open the control to see which flag applies.",
  },
  {
    q: "A scan says the problem is gone, but my remediation item is still open. Why?",
    a: "A finding counts as gone only when the new scan really checked for it. If the site did not answer, answered with a block or error page, or a check could not run, the result is inconclusive and nothing is closed. The same happens when the asset's address was changed after the finding was recorded, because a scan of another address proves nothing about the old one. Try again later, or ask an Auditor to close the item with a written reason.",
  },
  {
    q: "Why can I not review or finalize an assessment?",
    a: "Anyone who created, scoped, edited or submitted an assessment is barred from reviewing or finalizing it, so the person who checks the work is never the person who did it. Ask another auditor.",
  },
  {
    q: "Why can I not delete an evidence file?",
    a: "A file cannot be deleted while it backs a control in a submitted assessment, while that control is locked during a revision, or once an assessment using it is finalized. Unlink it from draft controls first, or upload a newer file instead.",
  },
  {
    q: "Where is the gap report for my assessment?",
    a: "It exists only after the auditor finalizes the assessment. Until then you can follow progress in the workspace.",
  },
  {
    q: "Who can see my name and e-mail?",
    a: "Every member of your organization can see the names and e-mail addresses of the other members, because owners of tasks must be recognisable. Nobody outside the organization can.",
  },
  {
    q: "I cannot find a menu item that this manual mentions.",
    a: "Menu items depend on your role. For example Members is shown only to Admins and Auditor Queue only to people who are an Auditor in at least one organization. On a narrow screen the top menu is hidden; open the pages from the dashboard tiles instead.",
  },
];

export default function UserManual() {
  return (
    <div className="px-0 sm:px-2">
      {/* ================= INTRO ================= */}
      <header className="pt-16 sm:pt-20 pb-8">
        <div className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/5 px-3 py-1 text-xs text-gray-300">
          <BookOpen size={14} aria-hidden="true" />
          Assetra User Manual
        </div>
        <h1 className="mt-5 text-3xl md:text-4xl font-bold tracking-tight bg-gradient-to-r from-white to-[#B19EEF] bg-clip-text text-transparent">
          How to use Assetra
        </h1>
        <p className="mt-4 max-w-3xl text-gray-300 leading-relaxed">
          Assetra helps an organization check its own cybersecurity honestly. You list your systems,
          scan them from the outside, answer the six areas of the NIST Cybersecurity Framework 2.0
          with proof, and have an independent auditor confirm the result. Whatever is still weak
          becomes a to-do list with owners and due dates.
        </p>
        <p className="mt-3 max-w-3xl text-gray-400 leading-relaxed">
          This manual is organized by what you want to do. Find your role in{" "}
          <a href="#roles" className="text-[#B19EEF] underline underline-offset-2">
            Who can do what
          </a>
          , then jump to the task.
        </p>

        {/* Table of contents for phones and tablets; the side menu shows on wide screens. */}
        <details className="mt-6 rounded-xl border border-white/10 bg-white/[0.03] lg:hidden">
          <summary className="cursor-pointer px-4 py-3 text-sm font-medium text-white">
            On this page
          </summary>
          <nav className="space-y-4 px-4 pb-4" aria-label="Manual contents">
            {manualGroups.map((group) => (
              <div key={group.title}>
                <p className="text-xs uppercase tracking-wider text-gray-500">{group.title}</p>
                <ul className="mt-1.5 space-y-1">
                  {group.items.map((item) => (
                    <li key={item.href}>
                      <Link href={item.href} className="block py-1 text-sm text-gray-300 hover:text-white">
                        {item.label}
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </nav>
        </details>
      </header>

      {/* ================= OVERVIEW ================= */}
      <Section
        id="overview"
        title="The big picture"
        intro="Every audit follows the same path. Each step has its own section below."
      >
        <Steps
          items={[
            <>Register your systems as <b className="text-white">assets</b> and prove you own your domains.</>,
            <>Run <b className="text-white">scans</b> to see what an outsider sees.</>,
            <>Upload <b className="text-white">evidence</b>: policies, screenshots, logs.</>,
            <>Start an <b className="text-white">assessment</b> and answer every control, attaching evidence.</>,
            <>Submit it to an <b className="text-white">auditor</b>, who checks the answers and the evidence.</>,
            <>Read the <b className="text-white">gap report</b> and work through the <b className="text-white">remediation items</b> (POA&amp;M).</>,
          ]}
        />
        <Note>
          Scores are calculated by fixed rules, not guessed. Two people with the same answers and
          the same evidence always get the same result. Assetra does not use an AI model today (see{" "}
          <a href="#roadmap" className="underline underline-offset-2">What is not available yet</a>).
        </Note>
      </Section>

      {/* ================= ROLES ================= */}
      <Section
        id="roles"
        title="Who can do what"
        intro="Every person has exactly one role in each organization. You may belong to several organizations with a different role in each. The Admin role is called Org Admin on the Members page."
      >
        <div className="grid gap-4 md:grid-cols-2">
          <RoleCard
            name="Admin"
            summary="Runs the organization."
            can={[
              "Everything a Security Lead can do",
              "Invite people, change roles and remove members (Members page)",
              "Accept a risk in the remediation tracker. Only Admins can.",
            ]}
            cannot={[
              "Review or finalize an assessment (that is for Auditors)",
              "Demote or remove the last Admin",
            ]}
          />
          <RoleCard
            name="Security Lead"
            summary="Prepares the audit."
            can={[
              "Register and retire assets, register and verify domains",
              "Start assessments, set the scope and submit for review",
              "Upload and delete evidence, answer any control",
              "Assign owners and due dates to remediation items and move them forward",
            ]}
            cannot={[
              "Invite people or change roles",
              "Accept a risk or sign off a remediation item",
            ]}
          />
          <RoleCard
            name="Contributor"
            summary="Answers the controls they know."
            can={[
              "Answer controls assigned to them or matching their audience tag (Technical, Governance or Business)",
              "Upload evidence and attach it to those controls",
              "Run scans, and move remediation items that they own",
            ]}
            cannot={[
              "Change the target maturity or who a control is assigned to",
              "Submit an assessment, delete evidence or register assets",
            ]}
          />
          <RoleCard
            name="Auditor"
            summary="Checks the work independently."
            can={[
              "Review submitted assessments, verify or reject evidence, request revisions and finalize",
              "Sign off a remediation item as remediated, with a written reason",
              "Read everything in the organization",
            ]}
            cannot={[
              "Edit answers, upload evidence or register assets",
              "Review an assessment they created, scoped, edited or submitted",
            ]}
          />
        </div>
        <p className="text-sm text-gray-400">
          Every member can read assets, scans, evidence, assessments, reports and the member list
          (names and e-mail addresses included) of their own organization, and can run scans.
        </p>
      </Section>

      {/* ================= GETTING STARTED ================= */}
      <Section id="start" title="Create your account and organization">
        <Sub title="Sign up">
          <Steps
            items={[
              <>Open the site and choose <Ui>Get Started</Ui>.</>,
              <>Choose <Ui>Don&apos;t have an account? Register here</Ui>. Enter your <Ui>Full Name</Ui> (optional), <Ui>Email Address</Ui> and <Ui>Password</Ui> (at least 8 characters), then press <Ui>Register</Ui>.</>,
              <>If your administrator turned on e-mail confirmation, open the message you received, then come back and press <Ui>Sign In</Ui>.</>,
            ]}
          />
          <p>Later visits: <Ui>Get Started</Ui>, then <Ui>Sign In</Ui>. <Ui>Logout</Ui> in the top bar ends your session.</p>
        </Sub>
        <Sub title="Create an organization">
          <p>
            The first time, the dashboard asks you to create one. Enter <Ui>Organization Name</Ui> (required), optionally <Ui>Business Sector</Ui> and <Ui>Employee Range</Ui>, and press <Ui>Create Organization &amp; Continue</Ui>. You become its Admin. To add another organization later, use <Ui>New Org</Ui> on the dashboard.
          </p>
          <p>
            When you belong to more than one organization, a selector in the top bar (or the Active Organization card on the dashboard) switches the active one. Everything you see (assets, evidence, assessments) belongs to the active organization only.
          </p>
        </Sub>
        <Sub title="Invite colleagues (Admin)">
          <Steps
            items={[
              <>Open <Ui>Members</Ui> in the top menu.</>,
              <>In <Ui>Create Invite</Ui> enter the colleague&apos;s <Ui>Email Address</Ui>, pick the role and, if you like, an audience tag (<Ui>Technical / IT</Ui>, <Ui>Governance / GRC</Ui> or <Ui>Business / Non-IT</Ui>), then press <Ui>Invite</Ui>.</>,
              <>Press <Ui>Copy Invite Link</Ui> and send the link to that person yourself. Assetra does not send e-mail. The link works once and expires after 7 days; it is shown only now.</>,
              <>Your colleague opens the link, signs in or registers <b className="text-white">with the same e-mail address</b>, and presses <Ui>Accept Organization Invite</Ui>.</>,
            ]}
          />
          <p>
            In the <Ui>Members</Ui> list an Admin can change a person&apos;s role or audience tag and press <Ui>Remove</Ui>. Pending invites are listed below the members. An organization must always keep at least one Admin.
          </p>
          <p>
            The audience tag decides which controls a Contributor sees as theirs: a Contributor tagged Technical works on technical controls, and so on. A Contributor with no tag works on controls nobody has been assigned to.
          </p>
        </Sub>
      </Section>

      {/* ================= ASSETS ================= */}
      <Section
        id="assets"
        title="Register and manage assets"
        intro="An asset is anything you want to protect and audit: a website, an API, a server, a database, a network, an endpoint or a SaaS service. Open Assets in the top menu to reach the Asset Registry."
      >
        <Sub title="Register an asset (Admin, Security Lead)">
          <Steps
            items={[
              <>Press <Ui>Register Asset</Ui>.</>,
              <>Fill in <Ui>Asset Name</Ui>, <Ui>Asset Type</Ui> and <Ui>Environment</Ui> (Production, Staging or Development).</>,
              <>Add the <Ui>URL (enables scanning)</Ui> for anything on the web. Without a URL the asset can be listed and audited but not scanned. <Ui>Hostname</Ui>, <Ui>Owner</Ui> and <Ui>Location</Ui> are optional.</>,
              <>Rate <Ui>Confidentiality</Ui>, <Ui>Integrity</Ui> and <Ui>Availability</Ui> as Low (1), Medium (3) or High (5): how bad would it be if the data leaked, was changed, or was unavailable? These ratings feed the risk score, and an asset with any High rating counts as high-impact.</>,
              <>Press <Ui>Register Asset</Ui> in the form.</>,
            ]}
          />
          <p>
            Use the pencil button on an asset row (<Ui>Edit asset</Ui>) to change details later. To stop tracking an asset press <Ui>Retire</Ui>, then <Ui>Confirm Retire</Ui>. A retired asset keeps its scan history (see the <Ui>Retired Assets</Ui> tab) but can no longer be edited or scanned.
          </p>
        </Sub>
      </Section>

      <Section
        id="domains"
        title="Prove you own a domain"
        intro="Anyone can scan the public face of a website. Looking for open network ports is more intrusive, so Assetra allows it only for domains you have proven are yours."
      >
        <Steps
          items={[
            <>In the Asset Registry press <Ui>Verify Domains</Ui>.</>,
            <>Type your domain, for example <code className="text-[#cdbff7]">acme.com</code>, with no <code className="text-[#cdbff7]">https://</code>, path or port, and press <Ui>Add Domain</Ui>. Only Admins and Security Leads can.</>,
            <>Assetra shows a text value (it starts with <code className="text-[#cdbff7]">assetra-verify=</code>). Press <Ui>Copy</Ui>.</>,
            <>At the company that hosts your DNS, add a <b className="text-white">TXT</b> record for the domain itself (host <code className="text-[#cdbff7]">@</code>) with that value. DNS changes can take minutes to hours.</>,
            <>Back in Assetra press <Ui>Verify Now</Ui>. The status changes from <Ui>Pending Verification</Ui> to <Ui>Verified · Ports Enabled</Ui>.</>,
          ]}
        />
        <p>
          A verified domain also covers its subdomains: after verifying <code className="text-[#cdbff7]">acme.com</code>, an asset at <code className="text-[#cdbff7]">app.acme.com</code> shows <Ui>Verified (Ports Enabled)</Ui>; others show <Ui>Unverified (Passive Only)</Ui>.
        </p>
      </Section>

      {/* ================= SCANS ================= */}
      <Section
        id="scans"
        title="Scan your assets"
        intro="A scan looks at your website from the outside, the way an attacker would, without changing anything."
      >
        <Sub title="What a scan checks">
          <Bullets
            items={[
              "The security certificate (valid, trusted, not expiring, modern version) and whether plain http redirects to https.",
              "Security headers and cookie settings sent by the site.",
              "E-mail and DNS hygiene: SPF, DMARC and CAA records.",
              "For verified domains only: whether risky network ports (databases, Telnet) are open to the internet.",
            ]}
          />
        </Sub>
        <Sub title="Scan an asset">
          <p>
            In the Asset Registry press <Ui>Run Scan</Ui> on the asset&apos;s row (it takes up to about 15 seconds), then <Ui>View Scan History</Ui> or <Ui>View Scan</Ui> to open the <Ui>Asset Scan Report</Ui>. It lists each finding with its severity and a <Ui>Remediation</Ui> hint, and under <Ui>Change From Previous Scan</Ui> shows <Ui>New Findings</Ui> and <Ui>Resolved Findings</Ui>. Everyone in the organization can run scans, including Auditors.
          </p>
        </Sub>
        <Sub title="Quick Scan any address">
          <Steps
            items={[
              <>Open <Ui>Quick Scan</Ui> in the top menu.</>,
              <>Enter the <Ui>Target URL</Ui> and press <Ui>Run Passive Scan</Ui>. A quick scan never checks ports.</>,
              <>The result is saved in your organization. To track the address, press <Ui>Save as Org Asset</Ui> and then <Ui>Save &amp; Link Scan</Ui> (Admin or Security Lead).</>,
            ]}
          />
        </Sub>
        <Note>
          A scan only counts as proof for a control when it actually checked that thing. If the site
          was down or did not answer, the scan says so, the old findings stay open, and nothing is
          marked fixed. Network exposure is treated as checked only for an asset under a verified
          domain.
        </Note>
      </Section>

      {/* ================= EVIDENCE ================= */}
      <Section
        id="evidence"
        title="Keep evidence in the vault"
        intro="Evidence is the proof behind your answers: a policy, a screenshot of a setting, a log, a report. Open Evidence in the top menu."
      >
        <Sub title="Upload a file (Admin, Security Lead, Contributor)">
          <Steps
            items={[
              <>In <Ui>Upload Evidence Artifact</Ui> choose a file (press the drop area, or drop the file). PDF, PNG, JPEG, DOCX and plain text files up to 10 MB are accepted. Assetra checks what the file really is, not just its name.</>,
              <>Enter a <Ui>Title</Ui> and a <Ui>Document Type</Ui> (Policy, Screenshot, Log Export, Audit / Scan Report or Config Export).</>,
              <>Set the <Ui>Evidence Date</Ui> (when it was produced) and optionally <Ui>Expires At</Ui>. If you leave it empty the file is valid for one year after the evidence date.</>,
              <>Press <Ui>Upload Evidence</Ui>.</>,
            ]}
          />
        </Sub>
        <Sub title="Statuses">
          <p>
            Every file starts as <Ui>Pending</Ui>. An Auditor marks it <Ui>Verified</Ui> or <Ui>Rejected</Ui> (a rejection needs a reason of at least 5 characters). A file past its expiry date is shown as <Ui>Expired</Ui>. The vault stores a fingerprint (SHA-256) of every file so that a later change would be noticed.
          </p>
          <p>
            Press the download button to open a file. The link works for 5 minutes. Admins and Security Leads can delete a file with the trash button, then <Ui>Delete Artifact</Ui>, unless it is locked (see the FAQ).
          </p>
        </Sub>
      </Section>

      {/* ================= ASSESSMENT ================= */}
      <Section
        id="assessment"
        title="Run an assessment"
        intro="An assessment answers every control of the six NIST CSF 2.0 functions (Govern, Identify, Protect, Detect, Respond, Recover) for one period. Open Assessments in the top menu."
      >
        <Sub title="1. Start it (Admin, Security Lead)">
          <Steps
            items={[
              <>Press <Ui>New Assessment</Ui> (or <Ui>Create First Assessment</Ui>).</>,
              <>Enter an <Ui>Assessment Title</Ui>, the <Ui>Period Start</Ui> and <Ui>Period End</Ui>, and the <Ui>Target Maturity (1–5)</Ui> you aim for. Two assessments of the same framework cannot cover overlapping periods.</>,
              <>Under <Ui>In-Scope Active Assets</Ui> tick the assets that belong in this audit (<Ui>Select all</Ui> and <Ui>Clear</Ui> help).</>,
              <>Press <Ui>Create Assessment</Ui>, then <Ui>Open Workspace</Ui>.</>,
            ]}
          />
          <p>
            Status of an assessment: <Ui>Draft</Ui> (being prepared), <Ui>Submitted</Ui> (waiting for the auditor, nobody can edit), <Ui>Revision Required</Ui> (the auditor sent some controls back) and <Ui>Finalized</Ui> (closed for good).
          </p>
        </Sub>
        <Sub title="2. Set the scope">
          <p>
            In <Ui>Assessment Scoping &amp; In-Scope Assets</Ui> switch the <Ui>Environment Scoping Toggles</Ui> (Public Web / APIs, Cloud or Infrastructure, Third-Party Vendors, Physical Datacenter, Remote Workforce) to match your reality. A control that only concerns something you switched off is marked not applicable. Press <Ui>Save Scoping</Ui>. <Ui>Scan All Web Assets</Ui> scans every in-scope website and API in one go so the evidence is fresh.
          </p>
        </Sub>
        <Sub title="3. Answer the controls">
          <p>
            Pick a function under <Ui>NIST CSF 2.0 Functions</Ui>. <Ui>Filter Controls</Ui> narrows the list to <Ui>All</Ui>, <Ui>My Assigned</Ui>, <Ui>Technical</Ui>, <Ui>Governance</Ui> or <Ui>Business</Ui>. Each control is a plain question. For each one:
          </p>
          <Bullets
            items={[
              <>Choose your <Ui>Claimed Maturity</Ui> from 1 (Initial) to 5 (Optimizing); a description of each level is shown. Be honest: it is checked.</>,
              <>If it does not apply to you, tick <Ui>Not Applicable (N/A)</Ui> and write the <Ui>N/A Justification</Ui>. It is required before submission.</>,
              <>Press <Ui>Attach Evidence</Ui> to link files from the vault (<Ui>Link</Ui>) or upload a new one on the spot. <Ui>Unlink</Ui> removes the link, not the file.</>,
              <>Add <Ui>Implementation Notes (optional)</Ui> for anything the auditor should know.</>,
            ]}
          />
          <p>
            Answers are saved automatically; the card shows <Ui>Saving...</Ui> and then <Ui>Saved</Ui>. You can only change controls that are yours: assigned to you, matching your audience tag, or unassigned if you have no tag. Others show <Ui>Assigned to someone else - view only</Ui> or <Ui>Not in your audience - view only</Ui>.
          </p>
        </Sub>
        <Sub title="4. Submit (Admin, Security Lead)">
          <p>
            Press <Ui>Submit for Auditor Review</Ui>. It is available when every applicable control has a claimed maturity, every N/A control has a justification, and every carried-over answer is confirmed. If something is missing, <Ui>Why submit is unavailable</Ui> lists it. An asset that was retired after you chose the scope is left out of the audit, and the message after submitting names it. Scanning an asset while the assessment is still a draft updates the draft right away, so conflicts show up before you submit.
          </p>
        </Sub>
      </Section>

      <Section
        id="carry"
        title="Carry forward last year’s audit"
        intro="Do not start from zero each period. A new assessment can copy a finished one."
      >
        <Steps
          items={[
            <>On the new-assessment form choose <Ui>Carry forward from previous finalized audit</Ui> (the other choice is <Ui>Start from scratch</Ui>) and pick the earlier audit.</>,
            <>Assetra copies the answers, N/A decisions, notes, targets, scoping and assets, and keeps evidence that is still valid. Expired or rejected evidence is not copied; it appears under <Ui>Needs fresh evidence</Ui> with the controls it was for, and retired assets are skipped.</>,
            <>Every copied answer shows <Ui>Carried over - confirm</Ui>. Read it, then press <Ui>Confirm</Ui> if it is still true, or change the answer. You cannot submit until each one is confirmed or changed. This stops last year&apos;s claims from being passed on unchecked.</>,
            <>Upload new evidence in the Evidence Vault for the controls that need it and link it.</>,
          ]}
        />
        <p>Only a finalized assessment of the same organization and framework can be carried forward.</p>
      </Section>

      {/* ================= AUDITOR ================= */}
      <Section
        id="auditor"
        title="Review as an auditor"
        intro="Open Auditor Queue in the top menu (shown if you are an Auditor in any organization). It lists submitted assessments of all those organizations, with the ones that have the most conflicts and unverified claims first."
      >
        <Steps
          items={[
            <>Press <Ui>Review Assessment</Ui> on an item.</>,
            <>For each control read the claim, the effective maturity, the linked evidence and the scan findings. Use <Ui>Verify</Ui> or <Ui>Reject</Ui> on evidence (a rejection needs a reason). You cannot verify or reject a file you uploaded yourself; the buttons are disabled for it.</>,
            <>Under <Ui>Auditor Decision</Ui> press <Ui>Approve</Ui> or <Ui>Request Revision</Ui>. A revision needs a comment explaining what to change. To replace the maturity score, pick a value in the override list (it starts at <Ui>No R5 Override</Ui>) and write a reason of at least 15 characters; the claim and the override both stay visible in the report.</>,
            <>Press <Ui>Save Reviews</Ui> to keep your decisions. To send work back, mark at least one control <Ui>Request Revision</Ui> and press <Ui>Request Revision</Ui> at the top. Only the flagged controls reopen for editing; the team fixes them and submits again.</>,
            <>When everything is settled press <Ui>Approve &amp; Finalize</Ui>, write the <Ui>Auditor Executive Summary</Ui> (at least 10 characters), tick the confirmation and press <Ui>Finalize Assessment</Ui>.</>,
          ]}
        />
        <Note>
          Finalizing cannot be undone. It is refused while a control is still waiting for revision, while a control with a conflict is neither approved nor overridden, or while evidence behind a claim of 3 or higher is not yet verified. You cannot finalize an assessment you created, scoped, edited or submitted.
        </Note>
      </Section>

      <Section
        id="report"
        title="Read the gap report"
        intro="Once an assessment is finalized, open it from the Assessments list with Report (or View Final Report in the workspace)."
      >
        <Bullets
          items={[
            "Overall risk tier, overall maturity and residual risk, with the executive summary and the auditor’s summary.",
            "Current against target maturity for each function, with the gap, conflicts and unverified claims.",
            "The assets in scope, the open scan findings with recommended fixes, and any evidence conflicts and auditor overrides.",
            "The remediation items created from this audit, with their live status, plus items of other audits that cover the same gaps, whether they are still open, closed or accepted.",
          ]}
        />
        <p>
          Press <Ui>Download Assetra PDF Report</Ui> for a copy to share. The findings and the summary are frozen at the moment of finalization; the remediation item status is always current. If the remediation items were not created, an Admin or Security Lead sees <Ui>Create remediation items</Ui>; press it once.
        </p>
      </Section>

      {/* ================= POAM ================= */}
      <Section
        id="poam"
        title="Fix the gaps: remediation tracker (POA&M)"
        intro="POA&M means Plan of Action and Milestones. Open POA&M in the top menu. Items appear automatically when an audit is finalized."
      >
        <Sub title="Where items come from">
          <Bullets
            items={[
              "Each applicable control whose effective maturity is below its target becomes an item.",
              "Each serious (high or critical) scan finding on an in-scope asset becomes an item that can be re-checked by scan.",
              "A gap that an active item from another audit already covers is not duplicated, and the report lists that item under Tracked in another audit. An accepted or remediated item from an earlier audit does not hide it, so a risk you accepted is asked about again at every audit, normally once a year.",
            ]}
          />
        </Sub>
        <Sub title="Priority and due date">
          <p>
            The priority follows the risk (Critical, High, Medium, Low). The due date is counted from the finalization day: <b className="text-white">15 days</b> for Critical, <b className="text-white">30</b> for High, <b className="text-white">90</b> for Medium and <b className="text-white">180</b> for Low. Admins and Security Leads can change the owner and date with <Ui>Owner &amp; due date</Ui>. Late items are marked <Ui>Overdue</Ui> and counted on the dashboard.
          </p>
        </Sub>
        <Sub title="Move an item forward">
          <Bullets
            items={[
              <><Ui>Open</Ui>, then <Ui>Start work</Ui> puts it <Ui>In progress</Ui>. When the fix is done press <Ui>Ready for verification</Ui> (status <Ui>Pending verification</Ui>). <Ui>Move back to open</Ui> and <Ui>Back to in progress</Ui> go the other way. Admins, Security Leads, and Contributors for items they own can do this.</>,
              <>For items that came from a scan press <Ui>Re-scan &amp; verify</Ui>. Assetra scans again (about 15 seconds). If the finding is gone, the item closes as <Ui>Remediated</Ui>. If it is still there, the item stays. If the site did not answer, answered with a block page, or the asset&apos;s address changed since the finding, the result is inconclusive, the message says why, and nothing changes.</>,
              <>An Auditor can press <Ui>Sign off as remediated</Ui> on an item that is <Ui>Pending verification</Ui>, even without a clean scan, but must write the <Ui>Reason for sign-off</Ui> (at least 15 characters). It is stored with the item. An Auditor who owns the item cannot sign it off; another Auditor does, or a clean re-scan closes it.</>,
              <>An Admin can press <Ui>Accept risk</Ui> and must write the <Ui>Rationale</Ui> (at least 15 characters). The item becomes <Ui>Risk accepted</Ui> and shows the date.</>,
            ]}
          />
          <p>
            <Ui>Remediated</Ui> and <Ui>Risk accepted</Ui> are final. Use the filters (<Ui>Priority</Ui>, owner, <Ui>My items</Ui>) to focus on your own work.
          </p>
        </Sub>
      </Section>

      {/* ================= SCORING ================= */}
      <Section
        id="scoring"
        title="How scores are worked out"
        intro="You claim a maturity from 1 to 5. The score Assetra uses (effective maturity) can be lower when the proof is missing."
      >
        <Bullets
          items={[
            <><b className="text-white">Unverified claim.</b> You claim 3 or more, but there is no evidence that is fresh and not rejected, and no clean recent scan. The control counts as 2.5 until proof exists.</>,
            <><b className="text-white">Evidence conflict.</b> You claim 4 or more, but a scan found a high or critical problem on an important asset (one with a High rating) for that control. The control counts as 2.0. The auditor must approve or override it before finalizing.</>,
            <><b className="text-white">Stale evidence.</b> Linked evidence expires before the end of the assessment period. Replace it.</>,
            <><b className="text-white">Auditor override.</b> The auditor can set the final value with a written reason. The claim and the flags stay visible.</>,
            <><b className="text-white">Not applicable.</b> Controls marked N/A are left out of the averages.</>,
          ]}
        />
        <p>
          Risk grows with the importance of the assets (their Confidentiality, Integrity and Availability ratings), the likelihood, any open scan findings, and falls as effective maturity rises. The result is a tier: Low, Medium, High or Critical.
        </p>
        <p>
          The dashboard shows the Active assets, Average scan score, Active assessments, Finalized assessments, Pending auditor reviews and Overdue remediation items of the active organization, plus open remediation items by priority and the latest scans.
        </p>
      </Section>

      {/* ================= FAQ ================= */}
      <Section id="faq" title="Frequently asked questions">
        <div className="space-y-3">
          {faqs.map((faq) => (
            <details
              key={faq.q}
              className="group rounded-xl border border-white/10 bg-white/[0.03] open:bg-white/[0.05]"
            >
              <summary className="cursor-pointer list-none px-4 py-3.5 font-medium text-white marker:content-none">
                {faq.q}
              </summary>
              <p className="px-4 pb-4 text-gray-300 leading-relaxed">{faq.a}</p>
            </details>
          ))}
        </div>
      </Section>

      {/* ================= ROADMAP ================= */}
      <Section id="roadmap" title="What is not available yet">
        <Bullets
          items={[
            <><b className="text-white">AI assistant.</b> A per-organization AI audit assistant is planned for a later release. It does not exist today, and no part of Assetra sends your data to an AI service.</>,
            <><b className="text-white">E-mail.</b> Assetra does not send notifications or invites by e-mail. Copy invite links and share them yourself.</>,
            <><b className="text-white">Checks Assetra cannot make.</b> Scans look at public web addresses and DNS. Things such as staff training or multi-factor authentication cannot be proven by a scan, so those controls always need evidence.</>,
          ]}
        />
        <p className="text-sm text-gray-400">
          Developers: setup instructions and the API description are in the project README and in <code>backend/swagger.yaml</code>.
        </p>
      </Section>

      <div className="h-16" />
    </div>
  );
}
