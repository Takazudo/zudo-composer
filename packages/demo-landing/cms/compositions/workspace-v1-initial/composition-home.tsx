import LinkedTemplate from "./composition-site-frame";

import { FaqAccordion, FeatureGrid, Hero, Image, LogoStrip, Section, SectionHeading, SignupForm, Stack, Stats, StepsRow, Testimonials } from "demo-landing/components";

function LocalCompositionContent() {
  return (
    <>
      <Hero primaryHref="#signup" secondaryHref="/pricing" />
      <LogoStrip count={6} />
      <Section
        anchor="features"
        band={false}
        content={
          <>
            <SectionHeading eyebrow="" intro="" as="h2" align="center" />
            <FeatureGrid columns="3" />
          </>
        }
      />
      <Section
        anchor="how"
        band={false}
        content={
          <>
            <SectionHeading eyebrow="" intro="" as="h2" align="center" />
            <StepsRow />
          </>
        }
      />
      <Section anchor="" band={false} content={<Image aspect="16/10" />} />
      <Section anchor="pricing" band={false} content={<SectionHeading eyebrow="" intro="" as="h2" align="center" />} />
      <Section anchor="" band={false} content={<Stats />} />
      <Section
        anchor=""
        band={false}
        content={
          <>
            <SectionHeading eyebrow="" intro="" as="h2" align="center" />
            <Testimonials />
          </>
        }
      />
      <Stack gap="md" align="start" />
      <Section
        anchor="faq"
        band={false}
        content={
          <>
            <SectionHeading eyebrow="" intro="" as="h2" align="center" />
            <FaqAccordion allowMultiple={false} />
          </>
        }
      />
      <Section anchor="signup" band={false} content={<SignupForm />} />
    </>
  );
}

export default function Composition() {
  return (
    <LinkedTemplate
      outlets={{
        "site-frame-outlet": <LocalCompositionContent />,
      }}
    />
  );
}
