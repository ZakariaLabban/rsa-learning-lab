# Verify a shared RSA public key

A fingerprint identifies the public key RSAcademy has loaded. To associate that
key with a person, compare it with the fingerprint they see for their own key.

1. Open [Keys → Other people’s keys](https://rsalearninglab.xyz/lecture/keys?tab=people).
   Add the person’s public key from their shared link, public-key file, or QR code.
2. Open the contact and find **Fingerprint**. Ask the person to open **My keys**
   on their own device and read the fingerprint of the key they meant to share.
   Compare it in person or over a call to a number you already trust. A message
   in the same chat that delivered the key could have come from the same sender
   as a substituted key.
3. Compare all 16 groups of four hexadecimal characters in order. If they all
   match, select **The fingerprint matches what [name] told me**.
4. If any group differs, leave the box unchecked and ask the person to confirm
   which key to use. Repeat the comparison whenever they replace their key.

A name on a share link or inside a key file is a label. The comparison is what
connects the received public key to the one the person confirmed.
