# GOV.UK's patterns, in the app

What to ask, in what words, and what to leave out, from the GOV.UK Design System's patterns, read on 23 December 2026. They're written for GOV.UK's website, so this also says where the app does something its own way.

Each pattern's page is `https://design-system.service.gov.uk/patterns/<name>/`, with its `name` here. Give the designer that link when you mention one.

How to write each part is in [questions.md](questions.md), [moving.md](moving.md) and [screens.md](screens.md).

## Use these nearly as they are

### Question pages: `question-pages`

- Ask only what the service needs, and only once in a journey.
- If it isn't plain why you're asking, say so: in the hint, or, as the app's postcode screen does, under the field, with a level 2 heading, "How we use this information", and a sentence.
- One thing on each screen. Fields that make up one answer, such as a date, go together.
- A hint is one short sentence, with no full stop and no link. Put anything longer in `text`, above the field. Never use `placeholder`: it goes when they type.
- Put "(optional)" at the end of an optional question's heading, or of the words above its field. Never mark what's required.
- Choices start with nothing chosen. Add "I do not know" or "None of these" if it's a real answer.
- The button is Continue, not Next. No progress bar: try fewer or simpler questions first.
- The app has no part for ticking several choices, a drop-down, a date picker or a long answer. If the designer asks for one, tell them.

### Errors: `validation`

Take an answer however it's typed, with spaces, hyphens or capitals, and refuse only what can't be right. The error shows above the field when they press the button. The app has no summary of errors at the top of the screen.

| What's wrong | Say |
| --- | --- |
| Nothing given | "Enter your full name", in the question's own words |
| Wrong format | "Enter an email address in the correct format". Add ", like name@example.com" only if there's no example on the screen |
| Too long, or not a number | "Full name must be 35 characters or less", "Height must be a number" |

Never "please", "sorry", "valid", "invalid", "This field is required" or "An error occurred". Someone who isn't eligible hasn't made an error: take them to a screen that says why, and what they can do instead.

### Details about a person

Copy these fields. Each goes on a screen of its own, under a heading that asks for it. Use only made-up details, in hints too: [words-and-data.md](words-and-data.md) has them.

```json fragment
{ "type": "text-field", "attributes": { "label": "Full name" }, "name": "full-name", "validation": [{ "rule": "required", "message": "Enter your full name" }] },
{ "type": "text-field", "attributes": { "label": "Email address", "hint": "We’ll only use this to send you a receipt", "type": "email" }, "name": "email", "validation": [{ "rule": "required", "message": "Enter your email address" }, { "rule": "pattern", "value": "^ *[^@ ]+@[^@ ]+\\.[^@ ]+ *$", "message": "Enter an email address in the correct format, like name@example.com" }] },
{ "type": "text-field", "attributes": { "label": "UK phone number", "hint": "We’ll only call if there’s a problem with your application", "type": "tel" }, "name": "phone", "validation": [{ "rule": "required", "message": "Enter a UK phone number" }, { "rule": "pattern", "value": "^[-+0-9(). ]{10,20}$", "message": "Enter a phone number, like 01632 960 001 or 07700 900 982" }] },
{ "type": "text-field", "attributes": { "label": "National Insurance number", "hint": "It’s on your National Insurance card, benefit letter, payslip or P60 – for example, ‘QQ 12 34 56 C’" }, "name": "ni-number", "validation": [{ "rule": "required", "message": "Enter your National Insurance number" }, { "rule": "pattern", "value": "^ *[A-Za-z]{2}([-. ]*[0-9]){6}[-. ]*[A-Da-d] *$", "message": "Enter a National Insurance number in the correct format" }] }
```

- **Names**, `names`: one field suits most names. Use First name and Last name only if the service needs the parts. Say if it must match a passport or licence. Don't ask for a title.
- **Email addresses**, `email-addresses`: say what it's for. Don't ask for it twice.
- **Phone numbers**, `phone-numbers`: ask only if it's needed, as not everyone can use a phone. Put the kind you need in the heading, such as "What is your UK mobile number?", and say why you'd call. Show it back as it was typed.
- **National Insurance numbers**, `national-insurance-numbers`: write it in full, never "NINO" or "NI number". Never use one to prove who someone is.

### Addresses: `addresses`

For a UK address, ask "What is your postcode?", then have them choose from the addresses found, as the app template's `postcode` and `choose-address` screens do ([data.md](data.md)). Give a way to type one that isn't listed: a second button, to a screen with Address line 1, Address line 2 (optional), Town or city, and Postcode. Leave out the county. The errors are "Enter address line 1, typically the building and street", "Enter town or city" and, as the app has it, "Enter a postcode in the correct format".

### Dates: `dates`

For a date they know, such as a date of birth, three fields, never a calendar. Take months as words too.

```json fragment
{ "type": "text", "attributes": { "colour": "secondary" }, "text": "For example, 31 3 1980" },
{ "type": "text", "text": "Day" },
{ "type": "text-field", "attributes": { "label": "Day" }, "name": "birth-day", "validation": [{ "rule": "required", "message": "Date of birth must include a day" }, { "rule": "pattern", "value": "^ *(0?[1-9]|[12][0-9]|3[01]) *$", "message": "Date of birth must be a real date" }] },
{ "type": "text", "text": "Month" },
{ "type": "text-field", "attributes": { "label": "Month" }, "name": "birth-month", "validation": [{ "rule": "required", "message": "Date of birth must include a month" }, { "rule": "pattern", "value": "^ *(0?[1-9]|1[0-2]|[A-Za-z]{3,9}) *$", "message": "Date of birth must be a real date" }] },
{ "type": "text", "text": "Year" },
{ "type": "text-field", "attributes": { "label": "Year" }, "name": "birth-year", "validation": [{ "rule": "required", "message": "Date of birth must include a year" }, { "rule": "pattern", "value": "^ *[0-9]{4} *$", "message": "Year must include 4 numbers" }] }
```

- An example has a day of 13 or more and a month of 9 or less, to show the order.
- A date on a document: match how it's written there. One they may not remember: take a month and year. One to choose, such as an appointment: list the dates, with the day of the week.
- Show it back in words, as 31 March 1980, and refuse a day or month that isn't one: [data.md](data.md) says how. A prototype can't compare dates, or refuse 31 February.

### Bank details: `bank-details`

Only to pay someone. If there's another way, first ask "How do you want to be paid?" Then one screen, "Bank or building society account details", with four fields, each with its name in `text` above it, as a date's are. Don't ask what type of account it is.

| Field | Hint | Errors |
| --- | --- | --- |
| Name on the account | | "Enter the name on the account" |
| Sort code | Must be 6 digits long | "Enter a sort code", "Sort code must be 6 digits" |
| Account number | Must be between 6 and 8 digits long | "Enter an account number", "Account number must be between 6 and 8 digits" |
| Building society roll number (if you have one) | You can find it on your card, statement or passbook | |

### Equality information: `equality-information`

Optional questions, after the answers are checked and before the end. Read [equality-questions.md](equality-questions.md) before writing one.

### Check answers: `check-answers`

One screen before the end, with a row for each answer, in groups if there are many. Turn long questions into short labels. Leave out questions they weren't asked, but show "Not provided" for an optional one they skipped. The button says what it does, such as Send application, so it's clear nothing's been sent yet.

### Confirmation: `confirmation-pages`

The heading says what's done: "Application sent". Then a made-up reference number, if there'd be one; "What happens next", with who does what, and when; and how to get help. Don't copy the website's green panel.

### Is the service right for them? `check-a-service-is-suitable`

If the rules are too much for a line or two on the first screen, ask a few short questions, then show the result: "You’re eligible for a fishing licence", with the cost and how long it takes, or why not and what to do instead. Don't ask them again later.

### Getting help: `contact-a-department-or-service-team`

A level 2 heading, such as "Get help with your application", then the phone number, "Monday to Friday, 9am to 5pm (closed on bank holidays)", an email address, and how soon they'll get an answer.

### When the service isn't working: `problem-with-the-service-pages`, `service-unavailable-pages`

- Broken: "Sorry, there is a problem with the service", then "Try again later."
- Closed on purpose: "Sorry, the service is unavailable", then the day, date and time it's back.

Then say what's happened to their answers, such as "We saved your answers. They will be available for 30 days." No codes, "technical difficulties" or "maintenance".

## The app does these its own way

- **Starting**, `start-using-a-service`. The website has a start page, with Start now. In the app, a row or button on a screen it already has opens the journey. The first screen is like the template's Your local services: a heading naming the task, a sentence or two on what will happen, and Continue. Add what matters before they start, such as the cost, how long it takes, and what they'll need to hand.
- **Navigating**, `navigate-a-service`. The tab bar, back and close are all there is: no service name, menu, breadcrumbs or footer.
- **Several tasks**, `complete-multiple-tasks`. Only for something long, done over several visits. The app has no task list, so use a grouped list: a `detail` row for each task, starting with a verb, "Completed" or "Incomplete" on its right, and an `information` row for one that "Cannot start yet". Let people do them in any order they can. Each ends back on the list, with `return` ([moving.md](moving.md)).
- **Stopping someone**, `interruption-pages`. Only before what can't be undone, or on an answer that's probably wrong. In the app it's a sheet, as Sign out is ([moving.md](moving.md)). Its buttons say what each does: "Yes, this is correct", "No, change my age".
- **Accounts**, `create-accounts`. People sign in to the app with GOV.UK One Login. Don't write a screen to create an account or sign in, unless the journey is about that.

## Leave these out

- `passwords`, `create-a-username`, `confirm-an-email-address`, `confirm-a-phone-number`: GOV.UK One Login does these when people sign in.
- `payment-card-details`: GOV.UK Pay takes payments, on its own pages. A card form in a prototype could be given a real card's number.
- `cookies-page`: for websites. The app's choice is on Settings: Share app usage statistics.
- `page-not-found-pages`: an app has no addresses to get wrong.
- `step-by-step-navigation`: for guidance on GOV.UK, never inside a service.
- `exit-a-page-quickly`: the app has no part for it. If the journey is about abuse, or could put someone at risk, tell the designer so, with the link.

Contains public sector information licensed under the [Open Government Licence v3.0](https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/), adapted from the [GOV.UK Design System](https://design-system.service.gov.uk/patterns/).
