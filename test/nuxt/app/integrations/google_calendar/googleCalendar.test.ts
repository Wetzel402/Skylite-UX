import { describe, expect, it } from "vitest";

import { toGoogleCalendarMergeDescription } from "~/integrations/google_calendar/googleCalendar";

describe("toGoogleCalendarMergeDescription", () => {
  it("strips Google auto-event and Gmail footers", () => {
    const withGmailFooter
      = "To see detailed information for automatically created events like this one, use the official Google Calendar app. https://g.co/calendar\n\nThis event was created from an email you received in Gmail. https://mail.google.com/mail?extsrc=cal&plid=ACUX6DPKQEwFY7ujTMqJkTxHHYUErPCJQ0fxqUk\n";
    const withAutoFooter
      = "To see detailed information for automatically created events like this one, use the official Google Calendar app. https://g.co/calendar";

    expect(toGoogleCalendarMergeDescription(withGmailFooter)).toBe("");
    expect(toGoogleCalendarMergeDescription(withAutoFooter)).toBe("");
  });

  it("keeps real description content around footers", () => {
    const description
      = "Patio table\n\nTo see detailed information for automatically created events like this one, use the official Google Calendar app. https://g.co/calendar";

    expect(toGoogleCalendarMergeDescription(description)).toBe("Patio table");
  });
});
