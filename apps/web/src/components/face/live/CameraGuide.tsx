// Step-by-step help on the Live tab: how a camera's photos get into the watched folder. Plain text only, no network.

/** What a camera's FTP screen asks for, and what to type. */
export const CAMERA_FIELDS: [asks: string, type: string][] = [
  ['Server, host or address', 'The laptop’s address from step 1 (like 192.168.1.23)'],
  ['Port', '21'],
  ['User name and password', 'The ones you made in FileZilla Server'],
  ['Passive mode', 'On'],
  ['Secure connection (FTPS or SFTP)', 'Off (plain FTP)'],
  ['Folder on the server', '/ (leave it empty)'],
  ['Photo type to send', 'JPEG (RAW files are very large)'],
]

export function CameraGuide() {
  return (
    <div className="fr-guide">
      <p className="muted fr-note">
        The camera sends each photo to this laptop, and Wedmanage picks them up from a folder. Do steps 1 to 3 once, before the event, and try one photo.
      </p>

      <details>
        <summary>1. Set up the laptop (FileZilla Server, free)</summary>
        <ol>
          <li>
            Download <strong>FileZilla Server</strong> from{' '}
            <a href="https://filezilla-project.org" target="_blank" rel="noopener noreferrer">
              filezilla-project.org
            </a>{' '}
            and install it. It is free. Download it only from that site.
          </li>
          <li>Make a new folder for the camera, for example “Camera photos” on the Desktop.</li>
          <li>In FileZilla Server, add a user: choose a user name and a password, set the user’s folder to “Camera photos” and allow reading and writing.</li>
          <li>If Windows asks about the firewall, allow it on private networks.</li>
          <li>
            Find the laptop’s address on the Wi-Fi: Settings → Network &amp; internet → Wi-Fi → your network → Properties → “IPv4 address”. It looks like 192.168.1.23. Write it down.
          </li>
        </ol>
      </details>

      <details>
        <summary>2. Tell the camera where to send photos</summary>
        <p>
          Open the camera’s network or Wi-Fi menu and look for <strong>FTP</strong> (also called FTP upload or FTP transfer). The menu names are different on each camera, so check its manual if you cannot find it. Fill in:
        </p>
        <table className="fr-guide-table">
          <thead>
            <tr>
              <th scope="col">The camera asks for</th>
              <th scope="col">Type</th>
            </tr>
          </thead>
          <tbody>
            {CAMERA_FIELDS.map(([asks, type]) => (
              <tr key={asks}>
                <th scope="row">{asks}</th>
                <td>{type}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p>Then turn on sending after each shot. The camera and the laptop must be on the same Wi-Fi, or on the same phone hotspot. The laptop needs internet for Wedmanage; the camera does not.</p>
      </details>

      <details>
        <summary>3. Point Wedmanage at the folder</summary>
        <p>Above, click “Choose folder and start” and pick the “Camera photos” folder. Keep this page open.</p>
      </details>

      <details>
        <summary>Try it with one photo</summary>
        <ol>
          <li>Take a photo. It should appear in the “Camera photos” folder within a few seconds.</li>
          <li>Wedmanage looks at the folder every 10 seconds. A few photos wait up to about 30 seconds for more to join them, then go up together (15 at a time at most).</li>
          <li>The line under “Watching” then shows the photo as sent, and it is in the event folder “Live photos”.</li>
        </ol>
      </details>

      <details>
        <summary>My camera has no FTP</summary>
        <p>
          Join the camera to the laptop with its USB cable and use a tethering program: Lightroom, Capture One, or your camera maker’s own free program. Set it to save every photo into the “Camera photos” folder, then do step 3. FileZilla is not needed.
        </p>
      </details>

      <details>
        <summary>Good to know</summary>
        <ul>
          <li>Plain FTP sends the password without hiding it. Use your own router or phone hotspot, not a public Wi-Fi at the venue.</li>
          <li>Keep the laptop plugged in and stop it sleeping: Settings → System → Power → set “Sleep” to Never while plugged in.</li>
          <li>Your original photos stay in the folder on the laptop. Wedmanage only reads them.</li>
        </ul>
      </details>
    </div>
  )
}
