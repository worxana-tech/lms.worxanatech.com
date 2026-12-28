export const requiredFields = ['short_name','legal_name','support_email']
export const sections = {
  brand: [
    ['short_name','Short name',26,'Header, menus, account messages and downloads.'],
    ['product_name','Product name',40,'Beside your name in the header and on sign-in screens.'],
    ['legal_name','Legal name',90,'Footer, policies, certificates and receipts.'],
    ['footer_line','Footer line',110,'Shown below the organisation name on every page.'],
  ],
  support: [
    ['support_email','Support email',120,'Contact links and policy pages.'],
    ['support_phone','Phone',20,'Call link on the Contact page. Use an Indian number.'],
    ['support_address','Postal address',300,'Contact page. Use a new line for each address line.'],
    ['social_linkedin','LinkedIn',200,'Paste the full address. Leave blank to hide it.'],
    ['social_instagram','Instagram',200,'Paste the full address. Leave blank to hide it.'],
    ['social_youtube','YouTube',200,'Paste the full address. Leave blank to hide it.'],
    ['social_facebook','Facebook',200,'Paste the full address. Leave blank to hide it.'],
  ],
  invoices: [
    ['invoice_name','Legal name on invoices',90,'Invoice header. Leave blank to use the brand’s legal name.'],
    ['invoice_address','Invoice address',160,'Invoice header. Leave blank to use the support address.'],
    ['invoice_email','Invoice email',100,'Invoice contact line. Leave blank to use the support email.'],
    ['invoice_gstin','GSTIN',15,'Optional 15-character registration number on invoices.'],
  ],
  payments: [
    ['upi_vpa','UPI ID',100,'Payment instructions on unpaid orders. Use name@bank.'],
    ['upi_name','Payee name',90,'Name students should see in their UPI app.'],
  ],
  home: [
    ['hero_eyebrow','Eyebrow',70,'Small line above the headline.'],
    ['hero_headline','Headline',100,'Main heading on Home.'],
    ['hero_highlight','Highlighted ending',60,'Optional. Must match the final words of the headline.'],
    ['hero_intro','Intro paragraph',340,'Below the headline and above the buttons.'],
    ['card_1_title','Card 1 title',48,'Heading beside the fixed feature icon.'],
    ['card_1_text','Card 1 text',180,'Description under this feature heading.'],
    ['card_2_title','Card 2 title',48,'Heading beside the fixed feature icon.'],
    ['card_2_text','Card 2 text',180,'Description under this feature heading.'],
    ['card_3_title','Card 3 title',48,'Heading beside the fixed feature icon.'],
    ['card_3_text','Card 3 text',180,'Description under this feature heading.'],
    ['card_4_title','Card 4 title',48,'Heading beside the fixed feature icon.'],
    ['card_4_text','Card 4 text',180,'Description under this feature heading.'],
  ],
}

export const images = {
  brand: [['logo_path', 'Logo', 'Header, receipts and PDF documents.'], ['dark_logo_path', 'Dark mode logo', 'Optional alternative for dark backgrounds.']],
  payments: [['qr_path', 'Payment QR', 'Scan-to-pay image on the learner’s order.']],
}

export const deploymentFields = {
  invoice_name: 'INVOICE_BUSINESS_NAME', invoice_address: 'INVOICE_ADDRESS', invoice_email: 'INVOICE_EMAIL',
  invoice_gstin: 'INVOICE_GSTIN', upi_vpa: 'UPI_PAYEE_VPA', upi_name: 'UPI_PAYEE_NAME',
}

// Also used when running the public demo without a database.
export const defaults = {
  short_name: 'Worxana',
  product_name: 'Learning Centre',
  legal_name: 'Worxana Technologies LLP',
  footer_line: 'ServiceNow training, Guntur',
  support_email: 'info@worxanatech.com',
  support_phone: '+91 95026 49393',
  support_address: 'Ground Floor, 3-29-13/24/A, Krishna Nagar\nGuntur, Andhra Pradesh 522006',
  invoice_name: 'Worxana Technologies LLP',
  invoice_address: 'Ground Floor, 3-29-13/24/A, Krishna Nagar, Guntur, Andhra Pradesh 522006',
  invoice_email: 'info@worxanatech.com',
  invoice_gstin: null,
  upi_vpa: null,
  upi_name: null,
  hero_eyebrow: 'Worxana Learning Centre',
  hero_headline: 'Build skills for what’s next.',
  hero_highlight: 'what’s next.',
  hero_intro: 'Learn ServiceNow through practical courses, hands-on exercises, and paths for the role you want to grow into.',
  card_1_title: 'Live classes',
  card_1_text: 'Join scheduled sessions on Google Meet, with your attendance recorded.',
  card_2_title: 'Learn at your pace',
  card_2_text: 'Lessons, notes and class recordings in one place, whenever you need them.',
  card_3_title: 'Assessments',
  card_3_text: 'Timed course assessments that show exactly where you stand.',
  card_4_title: 'Certificates',
  card_4_text: 'Complete a course and earn a certificate anyone can verify online.',
  logo_path: null, dark_logo_path: null, qr_path: null,
  social_linkedin: null, social_instagram: null, social_youtube: null, social_facebook: null,
}

export function brandOf(row) {
  const short = row.short_name
  const full = [short, row.product_name].filter(Boolean).join(' ')
  // The original site omits the LLP suffix in editorial text.
  const organisation = row.legal_name.replace(/\s+LLP$/i, '')
  const filename = short.replace(/[^a-z0-9_-]+/gi, '-').replace(/^-+|-+$/g, '') || 'LMS'
  return { short, product: row.product_name, full, organisation, filename, legal: row.legal_name }
}
