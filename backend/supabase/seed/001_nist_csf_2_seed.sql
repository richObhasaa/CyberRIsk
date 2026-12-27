-- Assetra M1 Seed 001: NIST Cybersecurity Framework 2.0 & Common Control Framework (CCF)
-- Idempotent seed: safe to run repeatedly.

BEGIN;

-- 1. Framework
INSERT INTO frameworks (code, name, version, is_active)
VALUES ('nist_csf_2', 'NIST Cybersecurity Framework', '2.0', true)
ON CONFLICT (code) DO UPDATE
SET
  name = EXCLUDED.name,
  version = EXCLUDED.version,
  is_active = EXCLUDED.is_active;

-- 2. Framework Domains (6 NIST CSF 2.0 Functions)
INSERT INTO framework_domains (framework_id, code, name, sort_order)
SELECT f.id, v.code, v.name, v.sort_order
FROM frameworks f
CROSS JOIN (
  VALUES
    ('GV', 'Govern',   1),
    ('ID', 'Identify', 2),
    ('PR', 'Protect',  3),
    ('DE', 'Detect',   4),
    ('RS', 'Respond',  5),
    ('RC', 'Recover',  6)
) AS v(code, name, sort_order)
WHERE f.code = 'nist_csf_2'
ON CONFLICT (framework_id, code) DO UPDATE
SET
  name = EXCLUDED.name,
  sort_order = EXCLUDED.sort_order;

-- 3. Framework Requirements (36 Subcategories — 6 per Function)
INSERT INTO framework_requirements (domain_id, code, title, description)
SELECT fd.id, v.req_code, v.title, v.description
FROM framework_domains fd
JOIN frameworks f ON f.id = fd.framework_id AND f.code = 'nist_csf_2'
JOIN (
  VALUES
    -- Govern (GV)
    ('GV', 'GV.OC-01', 'Organizational Mission Context', 'The organizational mission is understood and informs cybersecurity risk management.'),
    ('GV', 'GV.RM-01', 'Risk Management Objectives', 'Risk management objectives are established and agreed to by organizational stakeholders.'),
    ('GV', 'GV.RR-02', 'Roles and Responsibilities', 'Roles, responsibilities, and authorities related to cybersecurity risk management are established and enforced.'),
    ('GV', 'GV.PO-01', 'Cybersecurity Policy', 'Policy for managing cybersecurity risks is established based on organizational context and reviewed regularly.'),
    ('GV', 'GV.OV-01', 'Oversight and Review', 'Cybersecurity risk management strategy outcomes are reviewed to inform and adjust strategy and direction.'),
    ('GV', 'GV.SC-01', 'Supply Chain Risk Program', 'A cybersecurity supply chain risk management program, strategy, and processes are established and agreed to.'),

    -- Identify (ID)
    ('ID', 'ID.AM-01', 'Hardware and Asset Inventories', 'Inventories of hardware and networked assets managed by the organization are maintained.'),
    ('ID', 'ID.AM-02', 'Software and Service Inventories', 'Inventories of software, services, and systems managed by the organization are maintained.'),
    ('ID', 'ID.AM-03', 'Data Flow Mapping', 'Representations of authorized network communication and internal and external data flows are maintained.'),
    ('ID', 'ID.RA-01', 'Vulnerability and Exposure Identification', 'Vulnerabilities and external exposures in assets are identified, validated, and recorded.'),
    ('ID', 'ID.RA-05', 'Risk Prioritization', 'Threats, vulnerabilities, likelihoods, and impacts are used to understand inherent risk and inform prioritization.'),
    ('ID', 'ID.IM-01', 'Continuous Improvement', 'Improvements are identified from security evaluations, audits, and operational lessons learned.'),

    -- Protect (PR)
    ('PR', 'PR.AA-03', 'Strong Authentication', 'Users, services, and hardware are authenticated with strong mechanisms including multi-factor authentication.'),
    ('PR', 'PR.AA-05', 'Least Privilege Access', 'Access permissions, entitlements, and authorizations are defined and enforced using least privilege.'),
    ('PR', 'PR.AT-01', 'Security Awareness Training', 'Personnel are provided with awareness and training so they possess the knowledge to perform tasks securely.'),
    ('PR', 'PR.DS-02', 'Data-in-Transit Protection', 'The confidentiality, integrity, and availability of data-in-transit are protected using modern cryptography.'),
    ('PR', 'PR.PS-01', 'Platform and Web Hardening', 'Configuration management and hardening baselines are established and applied across platforms and web applications.'),
    ('PR', 'PR.IR-01', 'Network and Environment Protection', 'Networks and environments are protected from unauthorized logical access and unnecessary service exposure.'),

    -- Detect (DE)
    ('DE', 'DE.CM-01', 'Network Monitoring', 'Networks and network services are monitored to find potentially adverse events.'),
    ('DE', 'DE.CM-02', 'Infrastructure and Cloud Monitoring', 'Cloud, server, and runtime environments are monitored to find potentially adverse events.'),
    ('DE', 'DE.CM-03', 'Identity and Activity Monitoring', 'Personnel activity and technology usage are monitored to detect suspicious behavior.'),
    ('DE', 'DE.AE-02', 'Event Analysis and Correlation', 'Potentially adverse events are analyzed and correlated to better understand associated activities.'),
    ('DE', 'DE.AE-03', 'Alert Aggregation and Triage', 'Information is correlated from multiple sources and triaged against defined severity criteria.'),
    ('DE', 'DE.AE-08', 'Incident Declaration Criteria', 'Incidents are declared when adverse events meet defined incident declaration criteria.'),

    -- Respond (RS)
    ('RS', 'RS.MA-01', 'Incident Response Plan', 'The incident response plan is executed in coordination with relevant third parties once an incident is declared.'),
    ('RS', 'RS.MA-02', 'Incident Triage and Categorization', 'Incident reports are triaged, validated, and categorized based on scope and business impact.'),
    ('RS', 'RS.AN-03', 'Root Cause and Forensic Analysis', 'Analysis is performed to establish what has taken place during an incident and identify the root cause.'),
    ('RS', 'RS.CO-02', 'Stakeholder Communication', 'Internal and external stakeholders are notified of incidents according to established communication protocols.'),
    ('RS', 'RS.CO-03', 'Regulatory and Legal Reporting', 'Information is shared with designated internal and external stakeholders in accordance with legal requirements.'),
    ('RS', 'RS.MI-01', 'Incident Containment', 'Incidents are contained promptly to prevent further impact and limit operational disruption.'),

    -- Recover (RC)
    ('RC', 'RC.RP-01', 'Recovery Plan Execution', 'The recovery portion of the incident response plan is executed once initiated from the response process.'),
    ('RC', 'RC.RP-03', 'Backup Integrity Verification', 'The integrity of backups and other restoration assets is verified before using them for restoration.'),
    ('RC', 'RC.RP-04', 'Recovery Testing and Continuity', 'Critical mission functions and cybersecurity risk management are considered to establish post-incident operational norms.'),
    ('RC', 'RC.RP-05', 'Restoration Verification', 'The integrity of restored assets is verified, systems and services are restored, and normal operating status is confirmed.'),
    ('RC', 'RC.CO-03', 'Recovery Stakeholder Updates', 'Recovery activities and progress in restoring operational capabilities are communicated to stakeholders.'),
    ('RC', 'RC.CO-04', 'Post-Incident Lessons Learned', 'Public updates on incident recovery and post-incident reviews feed improvements back into the security program.')
) AS v(domain_code, req_code, title, description)
  ON fd.code = v.domain_code
ON CONFLICT (domain_id, code) DO UPDATE
SET
  title = EXCLUDED.title,
  description = EXCLUDED.description;

-- 4. Canonical Controls (36 Controls — includes 4 exact scanner-linked technical controls)
INSERT INTO controls (
  code,
  title,
  plain_question,
  audience_tag,
  applicable_asset_types,
  scoping_tags,
  rubric_json,
  weight,
  default_target_maturity
)
VALUES
  -- ===== GOVERN (GV) =====
  (
    'CTRL-GOV-CONTEXT',
    'Organizational Risk Context',
    'Have you documented how cybersecurity risks relate to your core business goals, customers, and regulatory obligations?',
    'business',
    '[]'::jsonb,
    '[]'::jsonb,
    '{"1":"No documented link between business goals and cybersecurity priorities.","2":"Leaders discuss security context informally after incidents or customer questionnaires.","3":"Business context, critical services, and regulatory duties are documented and reviewed annually.","4":"Risk context is actively tracked with measurable thresholds reviewed quarterly by leadership.","5":"Cybersecurity risk context continuously drives budgeting, product design, and board reporting."}'::jsonb,
    1.00,
    3.00
  ),
  (
    'CTRL-GOV-STRATEGY',
    'Risk Management Objectives & Appetite',
    'Does leadership define clear risk appetite thresholds and measurable cybersecurity objectives for the organization?',
    'business',
    '[]'::jsonb,
    '[]'::jsonb,
    '{"1":"No risk appetite or formal security objectives exist.","2":"Informal expectations exist among executives but are not written down.","3":"Written risk appetite statements and annual security objectives are approved by leadership.","4":"Objectives include tracked KPIs and exceptions are formally escalated against risk appetite.","5":"Risk appetite dynamically governs project approvals, vendor onboarding, and continuous audits."}'::jsonb,
    1.00,
    3.00
  ),
  (
    'CTRL-GOV-ROLES',
    'Cybersecurity Roles & Accountability',
    'Are security responsibilities clearly assigned to named roles covering engineering, operations, governance, and independent audit?',
    'governance',
    '[]'::jsonb,
    '[]'::jsonb,
    '{"1":"Security duties are unassigned or handled ad hoc during emergencies.","2":"Key tasks rely on informal ownership with frequent gaps or single points of failure.","3":"Roles, escalation paths, and RACI responsibilities are documented and communicated.","4":"Ownership is enforced in onboarding, org charts, and separation-of-duties checks.","5":"Role accountability is continuously validated through access reviews, tabletop exercises, and audits."}'::jsonb,
    1.10,
    3.00
  ),
  (
    'CTRL-GOV-POLICY',
    'Information Security Policy Suite',
    'Do you maintain approved, up-to-date security policies that employees can easily access and are reviewed at least yearly?',
    'governance',
    '[]'::jsonb,
    '[]'::jsonb,
    '{"1":"No formal information security policies exist.","2":"Draft or outdated policies exist in scattered documents without approval.","3":"Core security policies are approved, versioned, accessible to staff, and reviewed annually.","4":"Policy acknowledgments and exception requests are tracked centrally with metrics.","5":"Policies are continuously aligned with regulatory changes and verified by control testing."}'::jsonb,
    1.10,
    3.00
  ),
  (
    'CTRL-GOV-OVERSIGHT',
    'Executive Security Oversight',
    'Does leadership review security posture, open audit gaps, and remediation progress on a predictable schedule?',
    'governance',
    '[]'::jsonb,
    '[]'::jsonb,
    '{"1":"Leadership receives no structured visibility into cybersecurity posture.","2":"Security updates happen only after major incidents or customer escalations.","3":"Management conducts documented periodic reviews covering risks, findings, and POA&M items.","4":"Executive dashboards track SLA compliance, overdue risks, and budget effectiveness quarterly.","5":"Independent assurance feeds directly into executive governance and automated risk tracking."}'::jsonb,
    1.00,
    3.00
  ),
  (
    'CTRL-GOV-SUPPLY-CHAIN',
    'Third-Party & Vendor Risk Management',
    'Do you assess the security posture of critical SaaS vendors and third-party providers before and during your relationship with them?',
    'business',
    '["saas"]'::jsonb,
    '["third_party_vendors"]'::jsonb,
    '{"1":"Vendors are adopted with no security review or inventory.","2":"Security reviews occur occasionally when requested by large customers.","3":"Critical vendors are inventoried, assessed via questionnaires or SOC 2 reports, and contractually bound.","4":"Vendor tiering drives recurring annual reviews and tracked remediation obligations.","5":"Continuous third-party risk monitoring and offboarding verification cover the full vendor lifecycle."}'::jsonb,
    1.10,
    3.00
  ),

  -- ===== IDENTIFY (ID) =====
  (
    'CTRL-ASSET-INV',
    'Asset Inventory & Classification',
    'Do you maintain an accurate registry of servers, endpoints, cloud resources, and web assets with owners and CIA criticality ratings?',
    'technical',
    '["web_app","api","server","database","network","endpoint"]'::jsonb,
    '["cloud_or_infra"]'::jsonb,
    '{"1":"No centralized asset inventory exists.","2":"Partial spreadsheets track some devices or servers but are frequently stale.","3":"Active assets are registered centrally with owners, environments, and CIA criticality ratings.","4":"Automated discovery reconciles cloud and network resources with documented exception alerts.","5":"Real-time asset graphs continuously tie ownership, exposure, and compliance scope together."}'::jsonb,
    1.20,
    3.00
  ),
  (
    'CTRL-SW-INV',
    'Software & SaaS Inventory',
    'Do you track approved applications, APIs, dependencies, and SaaS tools used across the organization?',
    'technical',
    '["web_app","api","saas","endpoint"]'::jsonb,
    '[]'::jsonb,
    '{"1":"No inventory of software packages or SaaS services is maintained.","2":"Teams keep informal lists of tools they use without central oversight.","3":"Approved software, services, and versions are inventoried and reviewed periodically.","4":"Software inventories integrate with dependency scanning and license or SSO directories.","5":"Automated SBOMs and shadow-IT discovery enforce continuous software lifecycle governance."}'::jsonb,
    1.00,
    3.00
  ),
  (
    'CTRL-DATA-FLOW',
    'Data Classification & Flow Mapping',
    'Have you mapped where sensitive customer or business data lives and how it moves between systems and external partners?',
    'governance',
    '["web_app","api","database","saas"]'::jsonb,
    '[]'::jsonb,
    '{"1":"Sensitive data locations and transfers are unknown.","2":"Engineers understand major data flows informally but diagrams are outdated or missing.","3":"Data classification labels and core data-flow diagrams are documented and reviewed annually.","4":"Architecture reviews update data-flow maps whenever new integrations or stores launch.","5":"Automated data discovery and DLP telemetry continuously verify authorized data boundaries."}'::jsonb,
    1.00,
    3.00
  ),
  (
    'CTRL-DOMAIN-DNS',
    'Domain Hygiene & DNS Security',
    'Are your public domains configured with strong DNS hygiene including SPF, DMARC enforcement, CAA records, and DNSSEC?',
    'technical',
    '["web_app","api"]'::jsonb,
    '["public_web"]'::jsonb,
    '{"1":"Public DNS records lack basic email spoofing or issuance protections.","2":"SPF or DMARC exists in monitor-only mode with unverified records or missing CAA.","3":"All production domains resolve cleanly with valid SPF, enforcing DMARC, and documented DNS ownership.","4":"DMARC reject policy, CAA restrictions, and DNSSEC are enforced and scanned regularly.","5":"Automated DNS drift alerts and external hygiene checks prevent unauthorized changes continuously."}'::jsonb,
    1.20,
    3.00
  ),
  (
    'CTRL-RISK-REGISTER',
    'Cybersecurity Risk Register',
    'Do you maintain a prioritized risk register scoring likelihood, impact, treatment decisions, and accountable owners?',
    'business',
    '[]'::jsonb,
    '[]'::jsonb,
    '{"1":"Risks are not formally recorded or prioritized.","2":"Issues appear in ad-hoc task lists without likelihood or impact scoring.","3":"A formal risk register scores inherent and residual risk with owners and treatment plans.","4":"Risk scoring updates automatically from audit findings and is reviewed quarterly.","5":"Dynamic risk quantification integrates real telemetry and executive risk-acceptance workflows."}'::jsonb,
    1.10,
    3.00
  ),
  (
    'CTRL-IMPROVEMENT',
    'Continuous Audit & Improvement Process',
    'Do findings from scans, audits, and incidents feed into a tracked remediation backlog with due dates and verification?',
    'governance',
    '[]'::jsonb,
    '[]'::jsonb,
    '{"1":"Findings are ignored or fixed only when someone remembers.","2":"Remediation tasks are tracked loosely without SLA targets or closure checks.","3":"A centralized POA&M tracks owners, priorities, due dates, and closure verification.","4":"Remediation SLAs are monitored with escalation for overdue high or critical items.","5":"Closed-loop re-verification and trend metrics continuously shrink audit gaps quarter over quarter."}'::jsonb,
    1.00,
    3.00
  ),

  -- ===== PROTECT (PR) =====
  (
    'CTRL-IAM-MFA',
    'Multi-Factor Authentication (MFA)',
    'Is strong multi-factor authentication enforced for all workforce logins, cloud consoles, admin portals, and remote access?',
    'technical',
    '["web_app","api","server","saas"]'::jsonb,
    '[]'::jsonb,
    '{"1":"Passwords alone are used across critical systems.","2":"MFA is optional or enabled only for a subset of privileged users.","3":"MFA is mandatory for all staff, remote access, and administrative interfaces.","4":"Phishing-resistant MFA is enforced with automated conditional access policies.","5":"Passwordless or hardware-backed FIDO2 MFA is continuously monitored with real-time anomaly step-up."}'::jsonb,
    1.50,
    3.00
  ),
  (
    'CTRL-IAM-LEAST-PRIV',
    'Least Privilege & Access Reviews',
    'Are user and service permissions restricted to the minimum needed, promptly revoked on offboarding, and periodically reviewed?',
    'technical',
    '["web_app","api","server","database","saas"]'::jsonb,
    '[]'::jsonb,
    '{"1":"Users routinely share accounts or hold broad admin privileges indefinitely.","2":"Access is granted loosely with infrequent manual cleanup when people leave.","3":"Role-based access controls, timely offboarding, and annual access reviews are documented.","4":"Quarterly privileged access reviews and JIT elevation limit standing admin rights.","5":"Automated identity governance continuously detects excess permissions and orphaned credentials."}'::jsonb,
    1.40,
    3.00
  ),
  (
    'CTRL-SEC-AWARENESS',
    'Security Awareness & Phishing Readiness',
    'Do employees complete regular security awareness training covering phishing, data handling, and incident reporting?',
    'business',
    '[]'::jsonb,
    '[]'::jsonb,
    '{"1":"No security awareness training is provided to staff.","2":"Informal reminders are sent occasionally after visible phishing attempts.","3":"All personnel complete documented onboarding and annual security awareness training.","4":"Role-specific training and periodic phishing simulations track completion and click rates.","5":"Continuous adaptive coaching embeds measurable security culture across all teams."}'::jsonb,
    0.90,
    3.00
  ),
  (
    'CTRL-ENC-TRANSIT',
    'Encryption in Transit (TLS & HTTPS)',
    'Are all public web apps and APIs protected with modern TLS 1.2/1.3, valid certificates, forced HTTPS redirects, HSTS, and secure cookies?',
    'technical',
    '["web_app","api"]'::jsonb,
    '["public_web"]'::jsonb,
    '{"1":"Sensitive traffic is exposed over plain HTTP or deprecated SSL/TLS versions.","2":"HTTPS is enabled on some endpoints but certificates, redirects, or HSTS are inconsistent.","3":"TLS 1.2 or higher with trusted certificates and HTTP-to-HTTPS redirects protect public apps.","4":"TLS 1.2/1.3, long-lived HSTS, Secure cookies, and automated renewal are verified by scans.","5":"TLS 1.3-first posture with certificate transparency monitoring and zero weak ciphers is continuously audited."}'::jsonb,
    1.50,
    3.00
  ),
  (
    'CTRL-WEB-HARDENING',
    'Web Security Headers & Hardening',
    'Do public web applications and APIs enforce hardened HTTP security headers, safe CORS policies, and minimal server banner exposure?',
    'technical',
    '["web_app","api"]'::jsonb,
    '["public_web"]'::jsonb,
    '{"1":"No security headers or hardening baselines are applied to web services.","2":"Default framework headers are used without CSP, frame protection, or CORS restrictions.","3":"Standard headers including CSP, nosniff, Referrer-Policy, and cookie flags are deployed.","4":"Hardened baselines forbid unsafe CSP wildcards, risky CORS, and version leaks with scan verification.","5":"Automated CI security header checks and runtime drift detection enforce hardening continuously."}'::jsonb,
    1.30,
    3.00
  ),
  (
    'CTRL-NET-EXPOSURE',
    'Network Segmentation & Exposed Port Control',
    'Are public-facing hosts locked down so administrative and database ports (such as SSH, RDP, MySQL, Postgres, or Redis) are not exposed to the internet?',
    'technical',
    '["web_app","api","server","network"]'::jsonb,
    '["public_web","cloud_or_infra"]'::jsonb,
    '{"1":"Internal or database services are directly reachable from the public internet without firewalls.","2":"Basic firewall rules exist but legacy or admin ports remain exposed intermittently.","3":"Only required web ports are exposed publicly; databases and admin ports sit behind VPN or private subnets.","4":"Regular verified port scans and security group audits confirm zero unauthorized exposed ports.","5":"Zero-trust segmentation and automated infrastructure-as-code guardrails block accidental exposure instantly."}'::jsonb,
    1.50,
    3.00
  ),

  -- ===== DETECT (DE) =====
  (
    'CTRL-NET-MONITOR',
    'Network Traffic & Perimeter Monitoring',
    'Do you monitor network traffic, firewall logs, and perimeter alerts to detect unauthorized access or anomalous spikes?',
    'technical',
    '["network","server","web_app"]'::jsonb,
    '["cloud_or_infra"]'::jsonb,
    '{"1":"No network logging or traffic monitoring is configured.","2":"Firewall logs exist briefly on devices without centralized review.","3":"Perimeter and VPC flow logs are centrally collected with basic alert rules.","4":"IDS/IPS or WAF telemetry actively flags scanning, brute force, and exfiltration patterns.","5":"Continuous threat-hunting analytics correlate network flows with endpoint and identity telemetry."}'::jsonb,
    1.10,
    3.00
  ),
  (
    'CTRL-CLOUD-MONITOR',
    'Cloud & Infrastructure Audit Logging',
    'Are control-plane audit logs, configuration changes, and server health events enabled and retained across your infrastructure?',
    'technical',
    '["server","database","api","web_app"]'::jsonb,
    '["cloud_or_infra"]'::jsonb,
    '{"1":"Infrastructure and cloud audit logging are disabled or unconfigured.","2":"Logging is enabled inconsistently in some environments with short retention.","3":"Centralized audit logs capture admin changes and access events with defined retention.","4":"Tamper-resistant log storage and automated drift alerts catch risky config changes immediately.","5":"Full-stack immutable telemetry supports automated compliance checks and real-time response."}'::jsonb,
    1.20,
    3.00
  ),
  (
    'CTRL-USER-MONITOR',
    'Identity & Privileged Activity Monitoring',
    'Do you monitor failed logins, impossible travel, privilege escalations, and sensitive data access events?',
    'technical',
    '["web_app","saas","endpoint"]'::jsonb,
    '[]'::jsonb,
    '{"1":"Authentication and privileged activity are not logged or reviewed.","2":"Logs are checked manually only after an account compromise is suspected.","3":"Login, MFA, and admin role changes are logged centrally with alerts for repeated failures.","4":"Behavioral anomalies and privileged escalations route automatically to an on-call queue.","5":"Continuous risk-adaptive identity monitoring triggers automated session revocation on compromise."}'::jsonb,
    1.10,
    3.00
  ),
  (
    'CTRL-LOG-CORRELATION',
    'Centralized Log Aggregation & Correlation',
    'Are security logs from apps, identity providers, and infrastructure forwarded to a central platform for cross-source analysis?',
    'technical',
    '["web_app","api","server","database","network"]'::jsonb,
    '["cloud_or_infra"]'::jsonb,
    '{"1":"Logs remain isolated on individual servers or are discarded quickly.","2":"Some teams forward logs ad hoc without standardized schemas or timestamps.","3":"Core security logs aggregate centrally with synchronized clocks and searchable retention.","4":"Automated correlation rules link related events across identity, app, and network layers.","5":"High-fidelity SIEM detections are version-controlled, tested regularly, and measured for coverage."}'::jsonb,
    1.10,
    3.00
  ),
  (
    'CTRL-ALERT-TRIAGE',
    'Security Alert Triage & SLAs',
    'Are security alerts classified by severity with clear on-call ownership and response time targets?',
    'technical',
    '[]'::jsonb,
    '[]'::jsonb,
    '{"1":"Alerts go unmonitored in crowded inboxes.","2":"Engineers glance at alerts sporadically with no defined severity priority.","3":"Documented triage playbooks assign severity tiers, owners, and response targets.","4":"Alert fatigue is actively tuned and response SLAs are tracked weekly.","5":"Automated enrichment and orchestration resolve low-risk alerts and accelerate critical triage."}'::jsonb,
    1.00,
    3.00
  ),
  (
    'CTRL-INCIDENT-DECLARE',
    'Incident Declaration Criteria',
    'Do you have unambiguous criteria defining when an adverse event escalates into a formal security incident?',
    'governance',
    '[]'::jsonb,
    '[]'::jsonb,
    '{"1":"No criteria exist to distinguish routine bugs from security incidents.","2":"Escalations rely on individual judgment during stressful situations.","3":"Written severity thresholds and escalation triggers define when incidents are formally declared.","4":"Criteria are tested during tabletop exercises and aligned with legal notification windows.","5":"Automated severity scoring and integrated war-room workflows trigger consistent declarations."}'::jsonb,
    1.00,
    3.00
  ),

  -- ===== RESPOND (RS) =====
  (
    'CTRL-IR-PLAN',
    'Incident Response Plan & Readiness',
    'Do you maintain a documented incident response plan detailing roles, contacts, containment steps, and escalation procedures?',
    'governance',
    '[]'::jsonb,
    '[]'::jsonb,
    '{"1":"No incident response plan exists.","2":"A rough checklist exists but lacks contact trees, playbooks, or recent review.","3":"An approved incident response plan covers common scenarios and is reviewed annually.","4":"Annual tabletop exercises validate the plan with engineering, legal, and executive teams.","5":"Regular live simulations and continuously updated playbooks ensure rapid coordinated execution."}'::jsonb,
    1.30,
    3.00
  ),
  (
    'CTRL-IR-TRIAGE',
    'Incident Triage & Case Tracking',
    'Are confirmed security incidents tracked in a dedicated workflow recording timeline, affected assets, scope, and evidence?',
    'technical',
    '[]'::jsonb,
    '[]'::jsonb,
    '{"1":"Incidents are handled over informal chat with no lasting record.","2":"Some tickets capture summaries without timelines or affected asset lists.","3":"Every incident gets a dedicated ticket documenting timeline, scope, owner, and actions taken.","4":"Structured case templates preserve forensic artifacts and integrate directly with the asset registry.","5":"Automated case management links telemetry, evidence integrity hashes, and post-mortem tracking."}'::jsonb,
    1.00,
    3.00
  ),
  (
    'CTRL-IR-FORENSICS',
    'Root Cause & Forensic Preservation',
    'Can your team preserve logs and system snapshots to determine root cause and attack vectors without destroying evidence?',
    'technical',
    '["server","database","endpoint","web_app"]'::jsonb,
    '["cloud_or_infra"]'::jsonb,
    '{"1":"No procedure exists to preserve logs or diagnose root cause.","2":"Troubleshooting often overwrites volatile state before evidence is collected.","3":"Documented procedures guide evidence capture, hashing, and root-cause analysis.","4":"Pre-staged forensic tooling and immutable snapshots speed safe investigation.","5":"Automated forensic isolation captures memory, logs, and chain-of-custody records on demand."}'::jsonb,
    1.00,
    3.00
  ),
  (
    'CTRL-IR-COMMS',
    'Internal & Customer Incident Communications',
    'Do you maintain approved communication templates and channels for notifying staff, executives, and affected customers during an incident?',
    'business',
    '[]'::jsonb,
    '[]'::jsonb,
    '{"1":"No incident communication plan or backup channels exist.","2":"Communications are drafted from scratch under pressure during incidents.","3":"Out-of-band channels, escalation lists, and draft customer templates are maintained.","4":"PR, legal, and support teams rehearse communication timelines during annual drills.","5":"Integrated status workflows deliver verified, timely updates aligned with recovery milestones."}'::jsonb,
    1.00,
    3.00
  ),
  (
    'CTRL-IR-NOTIFY',
    'Regulatory & Legal Breach Notification',
    'Have you mapped applicable breach notification deadlines and legal counsel contacts for jurisdictions and contracts you serve?',
    'governance',
    '[]'::jsonb,
    '[]'::jsonb,
    '{"1":"Notification requirements and legal contacts are unknown.","2":"Legal counsel is contacted ad hoc only after potential data loss occurs.","3":"Regulatory and contractual notice timelines are documented with designated legal owners.","4":"Notification workflows are validated against real data classification maps and contracts.","5":"Automated trigger checklists track statutory clocks from incident declaration to regulator filing."}'::jsonb,
    1.10,
    3.00
  ),
  (
    'CTRL-IR-CONTAIN',
    'Containment & Eradication Procedures',
    'Can engineering rapidly isolate compromised accounts, revoke tokens, block malicious IPs, and eradicate persistence?',
    'technical',
    '["web_app","api","server","network","endpoint"]'::jsonb,
    '[]'::jsonb,
    '{"1":"No documented containment steps exist for compromised hosts or accounts.","2":"Containment depends on manual ad-hoc actions by senior engineers.","3":"Runbooks define steps for account lockdown, token revocation, and host isolation.","4":"Automated scripts or cloud policies isolate compromised resources within target SLAs.","5":"Zero-trust controls and tested automation contain blast radius within minutes of detection."}'::jsonb,
    1.20,
    3.00
  ),

  -- ===== RECOVER (RC) =====
  (
    'CTRL-BCP-PLAN',
    'Business Continuity & Disaster Recovery Plan',
    'Do you maintain a documented recovery plan defining RTO and RPO targets for critical systems and business processes?',
    'governance',
    '[]'::jsonb,
    '[]'::jsonb,
    '{"1":"No disaster recovery or business continuity plan exists.","2":"Informal expectations exist around uptime without formal RTO or RPO targets.","3":"Approved DR plans specify RTO, RPO, dependencies, and step-by-step recovery ownership.","4":"Targets are tested annually and aligned with customer SLAs and vendor failover capabilities.","5":"Continuous resilience engineering validates multi-region failover and business continuity live."}'::jsonb,
    1.20,
    3.00
  ),
  (
    'CTRL-BACKUP-RESTORE',
    'Automated Backups & Ransomware Protection',
    'Are critical databases and configurations backed up automatically with encrypted, off-site or immutable copies protected from deletion?',
    'technical',
    '["database","server","web_app","api"]'::jsonb,
    '["cloud_or_infra"]'::jsonb,
    '{"1":"Critical systems lack regular automated backups.","2":"Backups run manually or reside in the same account and failure domain as production.","3":"Automated encrypted backups run on a defined schedule with separate access controls.","4":"Immutable or WORM off-site copies protect backups against ransomware and accidental deletion.","5":"Continuous point-in-time recovery and automated integrity monitoring cover all critical data stores."}'::jsonb,
    1.40,
    3.00
  ),
  (
    'CTRL-DR-TESTING',
    'Backup & Disaster Recovery Testing',
    'Do you periodically perform actual restore tests from backups to confirm systems recover within your RTO and RPO targets?',
    'technical',
    '["database","server","web_app","api"]'::jsonb,
    '["cloud_or_infra"]'::jsonb,
    '{"1":"Backups have never been tested by restoring to an isolated environment.","2":"Ad-hoc file restores occur occasionally with no formal validation log.","3":"Documented restore tests verify critical backups at least annually against RTO and RPO.","4":"Automated or quarterly DR drills exercise failover runbooks and record timing metrics.","5":"Continuous chaos and automated recovery rehearsals verify resilience with zero production impact."}'::jsonb,
    1.20,
    3.00
  ),
  (
    'CTRL-RESTORE-VERIFY',
    'Post-Recovery Integrity Verification',
    'Before returning restored systems to production, do you verify data integrity, scan for residual compromise, and rotate affected secrets?',
    'technical',
    '["database","server","web_app","api"]'::jsonb,
    '["cloud_or_infra"]'::jsonb,
    '{"1":"Systems are brought back online immediately without integrity or security checks.","2":"Operators run quick smoke tests before restoring customer traffic.","3":"Written checklists require malware checks, secret rotation, and data validation before cutover.","4":"Automated smoke tests and passive security re-scans gate traffic restoration.","5":"Cryptographic integrity checks and continuous post-recovery monitoring run automatically."}'::jsonb,
    1.00,
    3.00
  ),
  (
    'CTRL-RC-COMMS',
    'Recovery Progress Communications',
    'Do you provide clear, scheduled status updates to leadership, staff, and customers as services are restored?',
    'business',
    '[]'::jsonb,
    '[]'::jsonb,
    '{"1":"No process exists for communicating restoration progress or verified service status.","2":"Updates are sent sporadically without consistent ownership or timestamps.","3":"Assigned spokespersons deliver regular recovery updates through approved channels.","4":"Status pages and SLA trackers automatically reflect verified recovery milestones.","5":"Transparent stakeholder briefings tie recovery metrics directly to executive trust reporting."}'::jsonb,
    0.90,
    3.00
  ),
  (
    'CTRL-RC-LESSONS',
    'Post-Incident Reviews & Lessons Learned',
    'After every significant incident or DR drill, do you hold a blameless post-mortem and track corrective actions to completion?',
    'governance',
    '[]'::jsonb,
    '[]'::jsonb,
    '{"1":"Post-incident reviews are skipped once services come back online.","2":"Informal debriefs occur but findings rarely turn into tracked work.","3":"Blameless post-mortems document root causes, timelines, and assigned remediation items.","4":"Corrective actions link into the POA&M and update controls, detections, and runbooks.","5":"Cross-incident trend reviews continuously strengthen architecture and audit readiness."}'::jsonb,
    1.00,
    3.00
  )
ON CONFLICT (code) DO UPDATE
SET
  title = EXCLUDED.title,
  plain_question = EXCLUDED.plain_question,
  audience_tag = EXCLUDED.audience_tag,
  applicable_asset_types = EXCLUDED.applicable_asset_types,
  scoping_tags = EXCLUDED.scoping_tags,
  rubric_json = EXCLUDED.rubric_json,
  weight = EXCLUDED.weight,
  default_target_maturity = EXCLUDED.default_target_maturity;

-- 5. Control-to-Framework Mappings (36 1-to-1 + multi-mapping for CTRL-NET-EXPOSURE -> ID.AM-01)
INSERT INTO control_framework_mappings (control_id, requirement_id)
SELECT c.id, fr.id
FROM (
  VALUES
    -- GV
    ('CTRL-GOV-CONTEXT',      'GV.OC-01'),
    ('CTRL-GOV-STRATEGY',     'GV.RM-01'),
    ('CTRL-GOV-ROLES',        'GV.RR-02'),
    ('CTRL-GOV-POLICY',       'GV.PO-01'),
    ('CTRL-GOV-OVERSIGHT',    'GV.OV-01'),
    ('CTRL-GOV-SUPPLY-CHAIN', 'GV.SC-01'),

    -- ID
    ('CTRL-ASSET-INV',        'ID.AM-01'),
    ('CTRL-SW-INV',           'ID.AM-02'),
    ('CTRL-DATA-FLOW',        'ID.AM-03'),
    ('CTRL-DOMAIN-DNS',       'ID.RA-01'),
    ('CTRL-RISK-REGISTER',    'ID.RA-05'),
    ('CTRL-IMPROVEMENT',      'ID.IM-01'),

    -- PR
    ('CTRL-IAM-MFA',          'PR.AA-03'),
    ('CTRL-IAM-LEAST-PRIV',   'PR.AA-05'),
    ('CTRL-SEC-AWARENESS',    'PR.AT-01'),
    ('CTRL-ENC-TRANSIT',      'PR.DS-02'),
    ('CTRL-WEB-HARDENING',    'PR.PS-01'),
    ('CTRL-NET-EXPOSURE',     'PR.IR-01'),
    ('CTRL-NET-EXPOSURE',     'ID.AM-01'),

    -- DE
    ('CTRL-NET-MONITOR',      'DE.CM-01'),
    ('CTRL-CLOUD-MONITOR',    'DE.CM-02'),
    ('CTRL-USER-MONITOR',     'DE.CM-03'),
    ('CTRL-LOG-CORRELATION',  'DE.AE-02'),
    ('CTRL-ALERT-TRIAGE',     'DE.AE-03'),
    ('CTRL-INCIDENT-DECLARE', 'DE.AE-08'),

    -- RS
    ('CTRL-IR-PLAN',          'RS.MA-01'),
    ('CTRL-IR-TRIAGE',        'RS.MA-02'),
    ('CTRL-IR-FORENSICS',     'RS.AN-03'),
    ('CTRL-IR-COMMS',         'RS.CO-02'),
    ('CTRL-IR-NOTIFY',        'RS.CO-03'),
    ('CTRL-IR-CONTAIN',       'RS.MI-01'),

    -- RC
    ('CTRL-BCP-PLAN',         'RC.RP-01'),
    ('CTRL-BACKUP-RESTORE',   'RC.RP-03'),
    ('CTRL-DR-TESTING',       'RC.RP-04'),
    ('CTRL-RESTORE-VERIFY',   'RC.RP-05'),
    ('CTRL-RC-COMMS',         'RC.CO-03'),
    ('CTRL-RC-LESSONS',       'RC.CO-04')
) AS m(control_code, requirement_code)
JOIN controls c ON c.code = m.control_code
JOIN framework_requirements fr ON fr.code = m.requirement_code
JOIN framework_domains fd ON fd.id = fr.domain_id
JOIN frameworks f ON f.id = fd.framework_id AND f.code = 'nist_csf_2'
ON CONFLICT (control_id, requirement_id) DO NOTHING;

COMMIT;
