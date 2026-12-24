# Equality questions

The words for each, from the GOV.UK Design System's equality information pattern, read on 23 December 2026. They follow the government's harmonised standards, so keep the answers as they are, and in this order. The ethnic groups and religions are England's: Wales, Scotland and Northern Ireland have their own, so tell the designer if the service covers them.

- Ask only what the designer needs, to check the service is fair. If the service needs an answer to do its job, that's an ordinary question, not one of these.
- They go after "Check your answers", once the application is sent, and before the end.
- Each is a list of choices on a screen of its own ([questions.md](questions.md)), with "Prefer not to say" last.
- People trying the prototype should make up their answers. Say so in a note.

## First, ask if they'll answer

```json fragment
"equality": {
  "attributes": { "background": "modal" },
  "note": "Make up your answers to these questions.",
  "next": [
    { "when": { "is": { "equality": "Yes" } }, "go": "disability" },
    { "go": "done" }
  ],
  "components": [
    { "type": "heading", "attributes": { "level": "1", "size": "large-title" }, "text": "Do you want to answer the equality questions?" },
    { "type": "text", "text": "We have received your application. Before you finish, we’d like to ask some equality questions, to check our service is fair to everyone." },
    { "type": "text", "text": "These questions are optional. Your answers will not affect your application." },
    {
      "type": "grouped-list",
      "attributes": { "background": "subtle" },
      "children": [
        { "type": "grouped-list-row", "attributes": { "type": "selectable", "value": "Yes" }, "text": "Yes, answer the equality questions (takes 2 minutes)", "name": "equality", "chosen": { "icon": "check" }, "validation": [{ "rule": "required" }] },
        { "type": "grouped-list-row", "attributes": { "type": "selectable", "value": "No" }, "text": "No, skip the equality questions", "name": "equality", "chosen": { "icon": "check" }, "validation": [{ "rule": "required" }] }
      ]
    },
    { "type": "button-stack", "slot": "footer", "children": [{ "type": "button", "attributes": { "type": "submit" }, "text": "Continue", "action": "submit" }] }
  ]
}
```

## The questions

"Say more" is a second, optional field, shown `when` that answer is chosen: "How would you describe your background? (optional)", or the words given.

- **Age.** "What is your date of birth?" as in [patterns.md](patterns.md), with "If you prefer not to say, continue without entering any information", and no field required.
- **Disability.** "Do you have any physical or mental health conditions or illness lasting or expected to last 12 months or more?" Yes; No. If yes: "Do any of your conditions or illnesses reduce your ability to carry out day to day activities?", with "For example eating, washing, walking or going shopping". Yes, a lot; Yes, a little; Not at all.
- **Ethnic group.** "What is your ethnic group?" White; Mixed or multiple ethnic groups; Asian or Asian British; Black, African, Caribbean or Black British; Other ethnic group. Then "Which of the following best describes your White background?", or whichever they chose. The last answer in each is "say more":
  - White: English, Welsh, Scottish, Northern Irish or British; Irish; Gypsy or Irish Traveller; Any other White background.
  - Mixed or multiple ethnic groups: White and Black Caribbean; White and Black African; White and Asian; Any other mixed or multiple ethnic background.
  - Asian or Asian British: Indian; Pakistani; Bangladeshi; Chinese; Any other Asian background.
  - Black, African, Caribbean or Black British: African; Caribbean; Any other Black, African or Caribbean background.
  - Other, asked as "Which of the following best describes your background?": Arab; Any other ethnic group.
- **Marriage or civil partnership.** "What is your legal marital or registered civil partnership status?" Never married and never registered in a civil partnership; Married; In a registered civil partnership; Separated, but still legally married; Separated, but still legally in a civil partnership; Divorced; Formerly in a civil partnership which is now legally dissolved; Widowed; Surviving partner from a registered civil partnership.
- **Religion.** "What is your religion?" No religion; Christian, with "Including Church of England, Catholic, Protestant and all other Christian denominations"; Buddhist; Hindu; Jewish; Muslim; Sikh; Any other religion, to say more: "What is your religion? (optional)".
- **Sex and gender identity.** "What is your sex?" Female; Male. Then "Is the gender you identify with the same as your sex registered at birth?" Yes; No, to say more: "What is your gender identity? (optional)".
- **Sexual orientation.** "Which of the following best describes your sexual orientation?" Heterosexual or straight; Gay or lesbian; Bisexual; Other, to say more: "How would you describe your sexual orientation? (optional)".

Contains public sector information licensed under the [Open Government Licence v3.0](https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/), adapted from the [GOV.UK Design System](https://design-system.service.gov.uk/patterns/equality-information/).
