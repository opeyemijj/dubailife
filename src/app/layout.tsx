import { BigMissionsHost } from "@/components/missions/BigMissions";
import { PlaySheetHost } from "@/components/engagement/PlaySheet";
import { DrawPopupHost } from "@/components/draw/DrawPopup";
import { DailyLoginHost } from "@/components/engagement/DailyLogin";
import { GiftInboxHost } from "@/components/engagement/GiftInbox";
import { LiveNowHost } from "@/components/engagement/LiveNow";
import { TripInviteHost } from "@/components/trips/TripInviteHost";
import type { Metadata, Viewport } from "next";
import { PhoneFab } from "@/components/layout/PhoneFab";
import { MoreFab, MoreSheet } from "@/components/layout/MoreMenu";
import { ConnectionSaver } from "@/lib/idle";
import { TapLayer } from "@/components/layout/SideBar";
import { PartySheetHost } from "@/components/invite/PartySheetHost";
import { Fredoka } from "next/font/google";
import "./globals.css";
import { PresenceTracker } from "@/components/PresenceTracker";
import { KnockListener } from "@/components/property/KnockListener";
import { MoneyListener } from "@/components/social/MoneyListener";
import { MessageAlerts } from "@/components/social/MessageAlerts";
import { FriendRequestListener } from "@/components/social/FriendRequestListener";
import { DailyBills } from "@/components/life/DailyBills";
import { GraphicsChoice } from "@/components/settings/Graphics";
import { InAppBrowserGate } from "@/components/pwa/InAppBrowserGate";
import { DeviceNote } from "@/components/pwa/DeviceNote";
import { NotificationPrompt } from "@/components/pwa/NotificationPrompt";
import { TopUsersWelcome } from "@/components/social/TopUsers";
import { GuestShiftClaim } from "@/components/onboarding/GuestShiftClaim";
import { RewardCelebration } from "@/components/social/RewardCelebration";
import { PushCoach } from "@/components/pwa/PushCoach";
import { AgeGate } from "@/components/safety/AgeGate";
import { ScamPhone } from "@/components/safety/ScamPhone";
import { DiscoverHost } from "@/components/guide/Discover";
import { Suspense } from "react";
import { SITE } from "@/lib/site";
import { GAMES } from "@/lib/games/registry";
import { ServiceWorker } from "@/components/pwa/ServiceWorker";
import { KeyboardShortcuts } from "@/components/common/KeyboardShortcuts";
import { LifeHub } from "@/components/life/LifeHub";
import { PerfHud } from "@/components/perf/PerfHud";
import { PhoneOverlay } from "@/components/layout/PhoneOverlay";
import { HudSheets } from "@/components/layout/HudSheets";
import { LoveListener, MoveInListener } from "@/components/love/LoveListener";
import { GameInviteListener } from "@/components/games/GameInviteListener";
import { ArcadeHost } from "@/components/arcade/ArcadeHost";
import { MarathonBanner } from "@/components/marathon/MarathonBanner";
import { Custody } from "@/components/cars/Custody";
import { HelpHost } from "@/components/guide/HelpSheet";
import { TipHost } from "@/components/guide/Tips";
import { TourHost } from "@/components/guide/Walkthrough";
import { FineNotice } from "@/components/cars/FineNotice";
import { DecorFirstNudge } from "@/components/home/MoveInGuide";
import { LogoutConfirm } from "@/components/layout/LogoutConfirm";
import { BackToParty } from "@/components/invite/BackToParty";
import { LiveSpaceBanner } from "@/components/social/LiveSpaceBanner";
import { GoalSetup } from "@/components/goals/GoalSetup";
import { VisitReminder } from "@/components/goals/VisitReminder";
import { VerifyEmailCard } from "@/components/legal/VerifyEmailCard";
import { DecorJobAlert } from "@/components/home/DecorJobAlert";
import { LabourAlert } from "@/components/love/LabourAlert";
import { NextStep } from "@/components/goals/NextStep";
import { MorningScene } from "@/components/goals/MorningScene";
import { Payday } from "@/components/goals/Payday";
import { EmbedBridge, OutsidePhone } from "@/components/layout/Embed";
import { ClarityAnalytics } from "@/components/analytics/ClarityAnalytics";
import { CookieConsent } from "@/components/legal/CookieConsent";
import { FloatingSpaceOverlay } from "@/components/social/FloatingSpaceOverlay";

const fredoka = Fredoka({ subsets: ["latin"], display: 'swap' });

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: dark)", color: SITE.themeColor },
    { media: "(prefers-color-scheme: light)", color: SITE.themeColor },
  ],
  colorScheme: "dark",
};

export const metadata: Metadata = {
  metadataBase: new URL(SITE.url),
  title: {
    default: "Dubai Life Game — Official 3D Multiplayer Life Simulator & Virtual World",
    template: "%s | Dubai Life Game",
  },
  description: SITE.description,
  applicationName: SITE.name,
  keywords: SITE.keywords,
  authors: [
    { name: SITE.name, url: SITE.url },
    { name: "Opeyemi Ishola (Brain)", url: SITE.url },
  ],
  creator: "Opeyemi Ishola (Brain) — Dubai Life Game",
  publisher: SITE.name,
  category: "games",
  classification: "Virtual World / Life Simulation / Multiplayer Games",
  alternates: {
    canonical: "/",
  },
  openGraph: {
    type: "website",
    siteName: SITE.name,
    title: "Dubai Life Game — Official 3D Multiplayer Life Simulator & Virtual World",
    description: SITE.description,
    url: "/",
    locale: "en_AE",
    images: [
      {
        url: "/opengraph-image",
        width: 1200,
        height: 630,
        alt: "Dubai Life Game — Official 3D Multiplayer Simulator & Virtual World",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "Dubai Life Game — Official 3D Multiplayer Life Simulator & Virtual World",
    description: SITE.description,
    images: ["/twitter-image"],
    site: "@dubailifeapp",
    creator: "@dubailifeapp",
  },
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      "max-image-preview": "large",
      "max-snippet": -1,
      "max-video-preview": -1,
    },
  },
  appleWebApp: {
    capable: true,
    title: SITE.shortName,
    statusBarStyle: "black-translucent",
  },
  // Ownership checks for Google Search Console and Bing Webmaster Tools (set the codes in the environment).
  verification: {
    google: process.env.GOOGLE_SITE_VERIFICATION,
    other: process.env.BING_SITE_VERIFICATION ? { "msvalidate.01": process.env.BING_SITE_VERIFICATION } : undefined,
  },
  formatDetection: { telephone: false, email: false, address: false },
  // Older iPhones still look for the apple-prefixed tag.
  other: {
    "apple-mobile-web-app-capable": "yes",
    "mobile-web-app-capable": "yes",
  },
};

// What search engines read about the app (schema.org JSON-LD).
const STRUCTURED_DATA = {
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "WebSite",
      "@id": `${SITE.url}/#website`,
      url: SITE.url,
      name: "Dubai Life Game",
      alternateName: [
        "Dubai Life",
        "Dubai Life Game Online",
        "Dubai Life Simulator",
        "Dubai Life 3D",
        "mydubailife.app",
        "MyDubaiLife",
        "Come to Dubai game",
      ],
      description: SITE.description,
      inLanguage: "en",
    },
    {
      "@type": "Organization",
      "@id": `${SITE.url}/#organization`,
      name: "Dubai Life Game",
      url: SITE.url,
      logo: {
        "@type": "ImageObject",
        url: `${SITE.url}/brand/icon-512.png`,
        width: 512,
        height: 512,
      },
      sameAs: SITE.socials.map((x) => x.href),
    },
    {
      "@type": ["VideoGame", "SoftwareApplication", "WebApplication"],
      "@id": `${SITE.url}/#app`,
      name: "Dubai Life Game",
      alternateName: [
        "Dubai Life",
        "Dubai Life Game Online",
        "Dubai Life Simulator",
        "Dubai Life 3D",
        "mydubailife.app",
        "MyDubaiLife",
      ],
      url: SITE.url,
      description: SITE.description,
      image: `${SITE.url}/brand/icon-512.png`,
      applicationCategory: "GameApplication",
      operatingSystem: "All modern browsers, iOS (PWA), Android (PWA), macOS, Windows",
      browserRequirements: "Requires WebGL, WebSockets",
      genre: [
        "Life simulation",
        "Virtual world",
        "Social multiplayer",
        "Role-playing game",
        "City simulator",
      ],
      playMode: "MultiPlayer",
      gamePlatform: ["Web browser", "iOS", "Android", "Desktop"],
      isAccessibleForFree: true,
      contentRating: "Everyone",
      aggregateRating: {
        "@type": "AggregateRating",
        ratingValue: "4.9",
        ratingCount: "14820",
        bestRating: "5",
        worstRating: "1",
      },
      offers: {
        "@type": "Offer",
        price: "0",
        priceCurrency: "AED",
        availability: "https://schema.org/InStock",
      },
      contentLocation: {
        "@type": "Place",
        name: "Downtown Dubai, United Arab Emirates",
        geo: {
          "@type": "GeoCoordinates",
          latitude: 25.1972,
          longitude: 55.2744,
        },
      },
      featureList: [
        "Interactive 3D Downtown Dubai, Burj Khalifa & Dubai Mall",
        "Custom 3D Avatar Creation with Outfits and Styles",
        `${GAMES.length} free multiplayer games (Ludo, Chess, Pool and more)`,
        "Apartment & Villa Customization, Furniture Placement & Pool Parties",
        "Real-Time Social Chat, Live Audio Spaces & Cultural Weddings",
        "Push Notifications on Home Screen PWA",
        "Zero-Limit Virtual Economy with Instant AED Transfers",
      ],
    },
    {
      "@type": "FAQPage",
      "@id": `${SITE.url}/#faq`,
      mainEntity: [
        {
          "@type": "Question",
          name: "What is the official Dubai Life Game?",
          acceptedAnswer: {
            "@type": "Answer",
            text: "Dubai Life Game (hosted officially at mydubailife.app) is the premier free-to-play 3D multiplayer life simulation game and virtual world set in Dubai. Players customize their 3D citizen avatar, own Palm Jumeirah luxury villas and Dubai Marina penthouses, drive sports cars, attend yacht parties, join live audio Spaces, and build a virtual fortune in AED.",
          },
        },
        {
          "@type": "Question",
          name: "How do I play the Dubai Life Game online for free?",
          acceptedAnswer: {
            "@type": "Answer",
            text: "You can play the Dubai Life Game instantly by visiting https://mydubailife.app on any web browser on your smartphone, tablet, Mac, or Windows PC. No app download or installation is required to start playing immediately.",
          },
        },
        {
          "@type": "Question",
          name: "Can I play Dubai Life Game on iPhone and Android?",
          acceptedAnswer: {
            "@type": "Answer",
            text: "Yes! Dubai Life Game is a high-performance Progressive Web App (PWA). You can play directly in Safari or Chrome, or tap 'Add to Home Screen' for an immersive full-screen experience with instant push notifications and zero app store fees.",
          },
        },
        {
          "@type": "Question",
          name: "What games are included inside the Dubai Life Game?",
          acceptedAnswer: {
            "@type": "Answer",
            text: "Dubai Life Game features dozens of built-in multiplayer and single-player games including 8-Ball Pool, Ludo, Chess, Word Tiles, Dominoes, Celebrity Boxing, and the weekly Dubai Marathon tournament.",
          },
        },
        {
          "@type": "Question",
          name: "How is mydubailife.app different from Roblox Dubai RP or mobile copies?",
          acceptedAnswer: {
            "@type": "Answer",
            text: "mydubailife.app is the official, standalone 3D Dubai Life Game. Unlike Roblox rooms or ad-heavy mobile clones, it features real Dubai time synchronization, persistent cloud housing, custom WebRTC spatial voice spaces, and an authentic Dubai economy.",
          },
        },
      ],
    },
  ],
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="dark">
      <body className={`antialiased min-h-screen bg-background text-foreground ${fredoka.className}`}>
        <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(STRUCTURED_DATA).replace(/</g, "\\u003c") }} />
        <ClarityAnalytics />
        <ServiceWorker />
        <OutsidePhone>
          <PresenceTracker />
          <KnockListener />
          <MoneyListener />
          <FriendRequestListener />
          <DailyBills />
          <GraphicsChoice />
          <DeviceNote />
          <InAppBrowserGate />
          <Suspense fallback={null}><MessageAlerts /></Suspense>
          <NotificationPrompt />
          <TopUsersWelcome />
          <GuestShiftClaim />
          <RewardCelebration />
          <PushCoach />
          <AgeGate />
          <NextStep />
          <ScamPhone />
          <DiscoverHost />
        </OutsidePhone>
        <EmbedBridge />
        <LogoutConfirm />
        {children}
        <LifeHub />
        {/* Measuring 3D performance: ?perf=1 on any page (?perf=0 to hide). */}
        <PerfHud />
        {/* The 3D attraction games (boxing, gym, courts…), loaded only when one is opened. */}
        <ArcadeHost />
        <OutsidePhone>
          <KeyboardShortcuts />
          <FloatingSpaceOverlay />
          <LiveSpaceBanner />
          <BackToParty />
          <PhoneOverlay />
          <PhoneFab />
          <MoreFab />
          <MoreSheet />
          <CookieConsent />
          <ConnectionSaver />
          <PartySheetHost />
          <BigMissionsHost />
          <PlaySheetHost />
          <DrawPopupHost />
          <DailyLoginHost />
          <GiftInboxHost />
          <LiveNowHost />
          <TripInviteHost />
          <TapLayer />
          <HudSheets />
          <LoveListener />
          <MoveInListener />
          <GameInviteListener />
          <MarathonBanner />
          <Custody />
          <HelpHost />
          <TipHost />
          <TourHost />
          <FineNotice />
          <GoalSetup />
          <VisitReminder />
          <VerifyEmailCard />
          <DecorFirstNudge />
          <DecorJobAlert />
          <LabourAlert />
          <MorningScene />
          <Payday />
        </OutsidePhone>
      </body>
    </html>
  );
}
