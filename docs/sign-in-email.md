# The sign-in email

The email GOV.UK Notify sends when someone asks to sign in. Make it as an
email template in the Notify service, and set `NOTIFY_TEMPLATE_ID` to its id.
`((link))` is where Notify puts the link, which the server sends as the
template's one personalisation, `link`.

## Subject

```
Sign in to the GOV.UK app prototyping system
```

## Message

```
Use this link to sign in to the GOV.UK app prototyping system:

((link))

The link works once, for 15 minutes. Open it, then select Sign in.

If you did not ask to sign in, you can ignore this email. Nobody can sign in as you without the link.

Do not forward this email or share the link.
```
