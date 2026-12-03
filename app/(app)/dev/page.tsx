import { ApplyThemeScript, ReapplyThemeOnMount } from "@/components/theme-toggle";
import WelcomeDynamic from "@/components/welcome-dynamic";

export default function DevWelcomePage() {
  return (
    <div className="bg-background">
      <ApplyThemeScript />
      <ReapplyThemeOnMount />
      <WelcomeDynamic />
    </div>
  );
}
