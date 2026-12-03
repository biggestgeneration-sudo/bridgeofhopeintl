
import { getStore } from "@netlify/blobs";
import { createHash } from "node:crypto";

const jsonResponse = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" }
  });

export default async (request) => {
  if (request.method !== "POST") {
    return jsonResponse({ success: false, message: "Method not allowed." }, 405);
  }

  try {
    const data = await request.json();

    if (data["bot-field"]) {
      return jsonResponse({ success: true });
    }

    const fullName = String(data.full_name || "").trim();
    const email = String(data.email || "").trim().toLowerCase();
    const country = String(data.country || "").trim();

    if (!fullName || !email || data.consent !== "yes") {
      return jsonResponse({
        success: false,
        message: "Please complete the required fields and consent."
      }, 400);
    }

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return jsonResponse({
        success: false,
        message: "Please enter a valid email address."
      }, 400);
    }

    const store = getStore("community-subscribers");
    const emailKey = createHash("sha256").update(email).digest("hex");

    const subscriber = {
      full_name: fullName,
      email,
      country,
      registered_at: new Date().toISOString()
    };

    const result = await store.setJSON(emailKey, subscriber, {
      onlyIfNew: true
    });

    if (!result.modified) {
      return jsonResponse({
        success: false,
        duplicate: true,
        message: "This email address is already registered with our community."
      }, 409);
    }

    const apiKey = process.env.RESEND_API_KEY;
    const notificationEmail = process.env.SUBSCRIBER_NOTIFICATION_EMAIL;

    if (apiKey && notificationEmail) {
      try {
        const emailResponse = await fetch("https://api.resend.com/emails", {
          method: "POST",
          headers: {
            "Authorization": `Bearer ${apiKey}`,
            "Content-Type": "application/json"
          },
          body: JSON.stringify({
            from: "Bridge Of Hope International <onboarding@resend.dev>",
            to: [notificationEmail],
            subject: "New Community Registration",
            text:
              `A new person joined the community.\n\n` +
              `Name: ${fullName}\n` +
              `Email: ${email}\n` +
              `Country: ${country || "Not provided"}`
          })
        });

        if (!emailResponse.ok) {
          console.error("Resend notification error:", await emailResponse.text());
        }
      } catch (emailError) {
        console.error("Notification email failed:", emailError);
      }
    }

    return jsonResponse({
      success: true,
      message: "Your registration was received successfully."
    });

  } catch (error) {
    console.error("Subscriber registration error:", error);

    return jsonResponse({
      success: false,
      message: "Something went wrong. Please try again."
    }, 500);
  }
};
