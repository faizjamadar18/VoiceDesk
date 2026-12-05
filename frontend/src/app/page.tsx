import Navbar from "@/components/Navbar";
import HeroSection from "@/components/HeroSection";
// import TimeSavingsSection from "@/components/TimeSavingsSection";
import ProductivityGraphSection from "@/components/ProductivityGraphSection";
import VoiceToActionSection from "@/components/VoiceToActionSection";
import StopLookingSection from "@/components/StopLookingSection";
import StayOnTaskSection from "@/components/StayOnTaskSection";
import HeroDictationDemo from "@/components/HeroDictationDemo";
import LocalByDefaultSection from "@/components/LocalByDefaultSection";
// import WallOfLoveSection from "@/components/WallOfLoveSection";
import ClosingCtaSection from "@/components/ClosingCtaSection";
// import PreFooterCtaSection from "@/components/PreFooterCtaSection";
import Footer from "@/components/Footer";

/**
 * Landing page composing the active VoiceDesk product sections and footer.
 */
export default function Home() {
  return (
    <main className="min-h-screen bg-transparent relative selection:bg-blue-200">
      <Navbar />
      <HeroSection />
      {/* <TimeSavingsSection /> */}
      <ProductivityGraphSection />
      <VoiceToActionSection />
      <StopLookingSection />
      <StayOnTaskSection />
      <HeroDictationDemo />
      <LocalByDefaultSection />
      {/* <WallOfLoveSection /> */}
      <ClosingCtaSection />
      {/* <PreFooterCtaSection /> */}
      <Footer />
    </main>
  );
}
