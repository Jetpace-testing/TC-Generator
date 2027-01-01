# TC Generator

Makes test certificates (PDF) for customers. Choose the product, enter the customer,
serial numbers and readings, and click **Generate PDF**. A PDF can have one page per
serial number or one page for the whole batch.

## Starting it

The server starts by itself when you sign in to Windows (Task Scheduler task
**"TC Generator server"**, which runs `start-hidden.vbs` with no window and logs to
`server.log`). Open the **TC Generator** shortcut on the desktop, or go to
https://localhost:4870.

If it is not running, double-click **Start TC Generator.bat**, which starts it and opens
the browser. Or from a terminal: `npm start`.

A second task, **"TC Generator watchdog"**, runs the same launcher every 5 minutes: if the
server has stopped for any reason it is started again within 5 minutes, and if it is
running the launcher simply exits.

To stop it starting automatically, open Task Scheduler and disable or delete the
"TC Generator server" and "TC Generator watchdog" tasks.

If the laptop's network address changes (the router hands out a new one), run
`npm run cert` and restart the server, or colleagues get a certificate error. Asking
whoever manages the router for a fixed address (DHCP reservation) avoids this.

It needs Node.js 20+ and a headless browser to print the PDFs. The app uses the pinned
"Chrome for Testing" in `browsers\` (install or refresh it with `npm run browser`), so
Windows updates to Edge cannot break PDF generation; it falls back to the installed Edge
or Chrome if that folder is missing.

## Office network and sign-in

The server accepts connections from the whole office network. Colleagues open
`https://<this PC's address>:4870`, e.g. https://192.168.1.4:4870 or
https://jetpace-dell:4870 (the address is shown in the account menu at the top right).
Their PCs need nothing installed; PDFs are created on the server PC and appear in its
`output\` folder, and they download them from the app.

### HTTPS

The connection is encrypted with the office's own certificate. The server uses HTTPS
whenever a `certs\` folder exists (rename it away and restart to fall back to plain HTTP).
Certificates are made by `npm run cert` (`make-cert.js`, using the OpenSSL that comes
with Git for Windows). It creates in `certs\`:

- `ca.crt` — the office certificate authority. **Install it once on every PC that uses the
  app** by running `certs\Install CA certificate.bat` there (or by importing `ca.crt` into
  *Trusted Root Certification Authorities*). Until then the browser shows a certificate
  warning, which can be clicked through; the connection is still encrypted.
- `ca.key` — keep private (it can sign new server certificates).
- `server.crt`/`server.key` — the server's certificate, valid for `localhost`, the PC name and
  its current network addresses, for 825 days. Run `npm run cert` again and restart the
  server when it expires or when the PC's address changes; `ca.crt` stays the same, so the
  other PCs need nothing.

With HTTPS on, use `https://`, not `http://`: the server then only speaks HTTPS on port
4870, so an `http://` address gives a browser error. (Setting `HTTP_PORT=80` before
starting adds a plain-HTTP redirect so that `http://<address>` works too, if port 80 is
free on the server PC.)

For other PCs to reach it, Windows Firewall on the server PC must allow port 4870.
Run once, as Administrator:

    netsh advfirewall firewall add rule name="TC Generator" dir=in action=allow protocol=TCP localport=4870

Everyone signs in with a user name and password.

- **First run:** open http://localhost:4870 on the server PC itself and create the
  administrator account. This is only possible from the server PC and only while no
  users exist.
- **Administrators** add users, reset passwords and delete users from the account menu
  (top right) → **Manage users**. Anyone can change their own password there.
- Every certificate records who issued it (the **By** column in History).
- Passwords are stored hashed (scrypt) in `data\users.json`; nobody, including
  administrators, can read them. A forgotten password is reset from Manage users.
- `data\user-changes.log` records every account created, password changed or reset and
  account deleted, with who did it and when (never the password itself).
- After five wrong passwords from one PC, sign-in from it is blocked for a minute.
  Sessions last 12 hours of inactivity; restarting the server signs everyone out.
- Do not expose port 4870 to the internet.

To keep the app on this PC only, set the environment variable `HOST=127.0.0.1` before
starting it.

## Everyday use

1. Pick the **Certificate type**.
2. Enter the **customer**. Fill the **serial numbers** from a prefix, first number and
   quantity, or paste a list.
3. Type the **readings**: one row per serial number. Enter moves down, and you can
   paste a block copied from Excel. Errors and mA values are calculated for you.
   Readings outside the permissible error turn red, and you are asked to confirm before
   such a certificate is issued.
   - On the Jetpace Air Velocity and RH & T certificates the **reference reading is typed
     once per point** (in the Calibration points table) and each unit gets its
     **deviation**; the device reading (reference + deviation) and the mA values are
     calculated and printed.
   - On the Nextech reports each unit gets its **error** against the nominal value; the
     measured value (nominal + error) is calculated and printed.
   - Readings are never generated by the app. A blank reading prints blank.
4. Tick or untick **Print letterhead and stamp** (untick for pre-printed paper). On the
   Jetpace certificates the company stamp with signature (`letterheads\jetpace\stamp.png`)
   is printed above the sign-off box together with the letterhead, and left out with it.
   On Jetpace certificates you can also tick **Print "Details of the UUC output" box** and
   type the output (e.g. RS485, 4-20 mA); a small box "DETAILS OF THE UUC OUTPUT / RS485 /
   OK ✔" is then printed above the sign-off box. It is independent of the letterhead.
5. **Generate PDF.** The file is saved in `output\` and opens in a new tab.

**History** lists every certificate issued. **Reuse details** loads one back with today's
date and no readings, which is the quickest way to start the next customer's order.
**Exact copy** also loads the readings, for reissuing.

**Save as defaults** makes the current details (not dates or readings) the starting
point for that certificate type, for example after the calibration standard changes.
The defaults are kept in `data\defaults\` (delete a file there to undo).

## Library

**Library** (top bar) lists every PDF in the folder named in `library.json`, currently
`D:\Jetpace EMS\Modbus Mapping` (sub-folders included). Type in the search bar to filter
by name; several words must all match. **Preview** (or clicking a row) opens the PDF in
the pane on the right, **Download** saves it, and the Up/Down keys move through the list.

**Upload PDF** (or dragging PDF files onto the list) adds documents from any PC. They are
saved in the library folder on the server PC, in the sub-folder named by `uploadFolder`
in `library.json`. Only real PDF files are accepted, up to 100 MB each. If a document with
the same name exists, an administrator is asked whether to replace it; other users cannot
overwrite. Every upload is recorded in `data\library-changes.log` with who and when.

The folder is read each time the page loads, so documents can also be added, replaced or
removed directly in that folder on the server PC (removing is only possible there). To
use a different folder, edit `library.json` (no restart needed). Only PDF files inside
that folder can be opened, and only by signed-in users.

## Folders

| Folder | What is in it |
|---|---|
| `templates\<type>\template.json` | One folder per certificate type: fields, defaults, tables, formulas |
| `layouts\` | Page designs (`jetpace.njk`, `nextech.njk`) shared by the templates |
| `letterheads\` | Header, footer and signature images |
| `output\` | Generated PDFs |
| `data\history\` | One record per certificate issued (inputs and file name) |

## Adding a new certificate type

Copy the template folder closest to the new product, rename it (lowercase, dashes), and
edit its `template.json`. Restart the app. No programming is needed unless the new
certificate needs a different page design.

- `layout`: `jetpace` (title, label grids and a results table, laid out by `blocks`) or
  `nextech` (the Nextech test & calibration report).
- `pageMode`: `perUnit` for one page per serial number, `batch` for one page for all.
- `fields`: what the form asks for. `type` can be `text`, `number` or `date`. A
  `default` of `"today"` means today's date. `autoFrom` works a date out from another
  date field (e.g. due date = calibration date + 1 year - 1 day). `required` marks a
  field that must be filled.
- `tables`: each table has `values` and `columns`.
  - `values` with `"source": "point"` are the fixed rows of the table (such as nominal
    values), edited on the form. `"unit"` values are the readings typed per serial
    number. `"calc"` values are worked out with a formula, e.g. `"measured - nominal"`,
    and `limit` is the permissible error that turns a reading red.
  - `columns` say what each printed cell shows, with `{name}` placeholders.
    `{name|____}` prints `____` when the value is blank. `{n}` is the row number, `group`
    puts a shared heading over neighbouring columns and `sub` adds small text under a heading.
  - `minRows` prints numbered blank rows up to that many, `note` a line under the table, and
    `addRows` lets the form add rows when everything in a row is typed per serial number.
- `blocks` (jetpace layout): the page from top to bottom, using `title`, `heading`,
  `grid`, `table`, `spacer` and `signoff`.

Available placeholders are every field key, plus `serial`, `serialRange`
(`A to B`), `serialRangeStacked`, `serialFirst`, `serialLast`, `serialCount` and
`quantity` (`3 Nos.`).

## Tests

`npm test` checks the formulas, dates and serial numbers, and reproduces certificates
issued before this app (the Victory Airtech air velocity and RTD certificates, and the
Nextech DP and T&RH reports).
