# Add a program site from the Add Individual form

**Why:** an administrator adding an Individual for a new home had to close the
form, add the site under Sites & programs, and start again.

**What:** the Program site list ends with "+ Add a new program site…". Choosing
it opens the Add site fields (name, address, program, optional house manager)
inside the form. Create site saves it, selects it and keeps everything already
typed. Cancel closes the fields. Submitting the Individual while the new-site
fields are open asks to create or cancel the site first.

**Who:** people whose role can add sites (`sites.create`). House managers are
locked to their own home and are not offered it.

**How:** `AddSiteForm` gains an `embedded` mode (a fieldset with button
actions, since forms cannot nest; Enter creates the site instead of submitting
the outer form). `createSite` and its rules, including the duplicate-name
check, are unchanged.

**Approaches considered:** a link to the Sites page (loses the typed form), a
second dialog on top (two stacked dialogs on a phone), inline fields (chosen).
