This is a [Next.js](https://nextjs.org) project bootstrapped with [`create-next-app`](https://nextjs.org/docs/app/api-reference/cli/create-next-app).

## Getting Started

First, run the development server:

```bash
npm run dev
# or
yarn dev
# or
pnpm dev
# or
bun dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

You can start editing the page by modifying `app/page.tsx`. The page auto-updates as you edit the file.

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load [Geist](https://vercel.com/font), a new font family for Vercel.

## Offline checkout and webhook regression test

With Node.js 24, run `node --experimental-vm-modules scripts/test-checkout-phone.js` to check checkout date and time validation, that phone numbers and instructor IDs reach webhook bookings, and that failed booking saves and SimplyBook syncs return a retryable error. The test uses mocked Stripe and SimplyBook APIs and does not contact external services.

After checkout, the Stripe webhook submits the booking; the return page does not create a second booking or verify its status. Contact the team to confirm the training. Webhook delivery requires the Stripe webhook configuration and SimplyBook credentials.

Checkout accepts calendar dates in `YYYY-MM-DD` or `MMMM D, YYYY` format and times in 12-hour (`2:00 PM`) or 24-hour (`14:00` or `14:00:00`) format. Invalid dates and times are rejected before a payment session is created.

Run `node --experimental-vm-modules scripts/test-waitlist-email.js` to check the waitlist inquiry email draft and form handoff. The waitlist form opens the visitor's email app; the visitor must send the draft to contact the team.

Run `node --experimental-vm-modules scripts/test-time-slots-route.js` to check that SimplyBook availability and upstream errors are reported correctly. The test uses mocked responses and does not contact external services.
The time-slots endpoint returns HTTP 502 when the SimplyBook calendar lookup fails or returns an invalid result, rather than reporting an empty calendar as a successful lookup.
The time-slots endpoint accepts positive decimal `eventId` and `unitId` query parameters without leading zeroes, within JavaScript's safe integer range; invalid IDs return HTTP 400. When omitted, the event defaults to 2 and the instructor defaults to the event's first assigned instructor, if any.
The optional `date` parameter must be a valid calendar date in `YYYY-MM-DD` format; invalid or empty dates return HTTP 400. When omitted, it defaults to tomorrow in the server's local timezone.

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details.
