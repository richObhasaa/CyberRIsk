"use client";

import Navbar from "./components/Navbar";
import Plasma from "./components/landingBackground";
import GradientText from "./components/gradientText";
import Typewriter from "./components/Typewriter";
import RowLayout from "./layouts/RowLayout";
import StatsSection from "./layouts/StatsSection";
import FeatureSection from "./layouts/FeatureSection";
import ContentSection from "./layouts/ContentSection";
import BentoGrid from "./layouts/BentoGrid";

export default function Home() {
    return (
        <>
            <div className="h-screen w-full relative overflow-hidden">
                {/* Background Layer */}
                <div className="absolute h-screen w-full inset-0 z-0 text-white fade-in">
                    <div style={{ width: '100%', height: '100%', position: 'relative' }}>
                        <Plasma
                            color="#3d0be0"
                            speed={1}
                            direction="forward"
                            scale={2}
                            opacity={1}
                            mouseInteractive={false}
                        />
                    </div>
                </div>

                {/* Foreground Content */}
                <div className="relative z-10 w-full h-full flex flex-col justify-center items-center gap-1 text-white text-center px-4">
                    <Typewriter />
                    <div className="flex flex-col sm:flex-row items-center gap-2">
                        <p className="text-3xl md:text-4xl font-medium text-gray-300">with</p>
                        <GradientText
                            colors={["#ffffff", "#a09eff", "#6f3be8"]}
                            animationSpeed={8}
                            showBorder={false}
                            className="text-6xl md:text-7xl font-bold tracking-tight"
                        >
                            Assetra
                        </GradientText>
                    </div>
                </div>
                <div className="pointer-events-none absolute inset-x-0 bottom-0 h-64 bg-gradient-to-t from-black to-transparent" />
            </div>

            <ContentSection
                title="Evidence-Driven Security Audits"
                subtitle="Built on NIST CSF 2.0"
            />

            <FeatureSection
                features={[
                    {
                        title: "Evidence Vault",
                        description: "Upload policies, screenshots and logs. Each file is fingerprinted with SHA-256 and verified by an independent auditor.",
                        icon: "🔒",
                    },
                    {
                        title: "NIST-CSF Compliance",
                        description: "Assess the six NIST CSF 2.0 functions. Fixed rules check every maturity claim against evidence and scans.",
                        icon: "☁️",
                    },
                    {
                        title: "URL Scanner",
                        description: "Passive checks of TLS, headers, cookies and DNS. Port checks run only on domains you have verified.",
                        icon: "📜",
                    },
                ]}
            />

            <RowLayout
                title="Evidence-Backed Findings"
                subtitle="Verified, Not Assumed"
                content="Scan your public websites and APIs whenever you need and compare each result with the last one. A claim of strong controls needs proof: evidence your auditor verified, or a clean scan. Every gap becomes a remediation item with an owner and a due date."
                imageSrc="https://images.unsplash.com/photo-1526374965328-7f62d5cf1634?auto=format&fit=crop&w=1000&q=80"
                imageAlt="Security findings on a laptop"
            />

            <BentoGrid />

            <RowLayout
                title="Unified Security Command"
                subtitle="Complete Visibility"
                content="Keep your assets, scans, evidence, assessments and remediation items for each organization in one dashboard, with separate roles for admins, security leads, contributors and auditors."
                imageSrc="https://images.unsplash.com/photo-1550751827-4bd374c3f58b?auto=format&fit=crop&w=1000&q=80"
                imageAlt="Security Dashboard"
                reverse={true}
            />

            <ContentSection
                title="Ready to Secure Your Future?"
                subtitle="Join the Elite"
                content="Assetra provides the tools and intelligence needed to navigate the complex security landscape of today. Our platform is built by experts for experts, ensuring your organization stays one step ahead of tomorrow's threats."
            />
        </>
    );
}
