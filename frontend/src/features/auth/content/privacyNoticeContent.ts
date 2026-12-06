export interface PrivacyNoticeSection {
  heading: string;
  paragraphs?: string[];
  bullets?: string[];
  important_note?: string;
  closing_text?: string;
  contact?: {
    email: string;
  };
}

export interface PrivacyNoticePopup {
  title: string;
  type: string;
  platform: string;
  intro: {
    heading: string;
    text: string;
  };
  consent_notice: {
    text: string;
  };
  sections: PrivacyNoticeSection[];
  participant_consent: {
    heading: string;
    instruction: string;
    acknowledgements: string[];
  };
  actions: {
    agree: {
      label: string;
      required_for_consent: boolean;
    };
    decline: {
      label: string;
    };
  };
}

export const PRIVACY_NOTICE_POPUP: PrivacyNoticePopup = {
  title: 'Privacy Notice and Consent',
  type: 'privacy_consent',
  platform: 'Teaching for PROWESS Self-Assessment Platform',

  intro: {
    heading: 'Purpose',
    text: 'The AMATYC Self-Assessment Platform is provided by AMATYC to support participating institutions in evaluating departmental practices, identifying opportunities for improvement, and developing institutional action plans as part of the AMATYC project.',
  },

  consent_notice: {
    text: 'By accessing and using this platform, you acknowledge that you have read and understand this Privacy Notice and consent to the collection and use of information as described below.',
  },

  sections: [
    {
      heading: 'Information We Collect',
      paragraphs: [
        'The Teaching for PROWESS Self-Assessment Platform collects information that users voluntarily provide while participating in the self-assessment process, including:',
      ],
      bullets: [
        'User account information necessary to access the platform (e.g., name, institutional affiliation, and email address).',
        'Responses to self-assessment questions regarding departmental structures, policies, and practices.',
        'Administrative information necessary to support project participation.',
        'Limited system information, such as login activity and timestamps.',
      ],
      important_note:
        'The platform is not intended to collect student-level educational records or personally identifiable student information.',
    },

    {
      heading: 'Purpose of Data Collection',
      paragraphs: ['Information collected through the platform will be used to:'],
      bullets: [
        'Facilitate departmental self-assessment and institutional reflection.',
        'Support participating departments in identifying strengths, challenges, and opportunities for improvement.',
        'Inform the development and implementation of institutional action plans.',
        'Support coaching conversations and technical assistance provided through the Teaching for PROWESS project.',
        'Monitor project participation and progress.',
        'Evaluate and improve the Teaching for PROWESS model, self-assessment process, and related project resources.',
        'Produce aggregate summaries or reports describing overall project findings and trends.',
      ],
      important_note:
        'Individual responses will not be used for employee performance evaluations, personnel decisions, or purposes unrelated to the Teaching for PROWESS project.',
    },

    {
      heading: 'Who Will Have Access to Responses',
      paragraphs: [
        'Access to information submitted through the Teaching for PROWESS Self-Assessment Platform is limited to individuals with a legitimate project-related need and may include:',
      ],
      bullets: [
        'The submitting participant, as permitted by the platform.',
        "The institution's designated College lead(s).",
        'Portal administrators, who may see real names and emails when supporting the project.',
        'Assigned Teaching for PROWESS consultants and coaches supporting the institution.',
        'Authorized AMATYC project staff responsible for project administration, technical support, and evaluation.',
        'Authorized project partners, when necessary for project administration, reporting, or evaluation.',
      ],
      closing_text:
        'Access is limited to individuals authorized to support implementation of the Teaching for PROWESS project.',
    },

    {
      heading: 'Confidentiality',
      paragraphs: [
        'AMATYC will make reasonable efforts to maintain the confidentiality of participant responses.',
        'Whenever practical, information shared outside the immediate project team will be presented in summary or aggregate form rather than identifying individual participants.',
      ],
      important_note:
        'Because departmental implementation teams are typically small, complete anonymity cannot be guaranteed. College leads see mathematician aliases rather than real names. Portal administrators, assigned Teaching for PROWESS consultants, and authorized project staff may have access to identifiable responses when necessary to support coaching, project implementation, and institutional planning.',
    },

    {
      heading: 'Data Stewardship and Security',
      paragraphs: [
        'AMATYC serves as the administrator and steward of the Teaching for PROWESS Self-Assessment Platform and is responsible for maintaining information collected through the system.',
        'Reasonable administrative and technical safeguards are used to protect information from unauthorized access, disclosure, alteration, or destruction.',
        'Information will be retained only as long as necessary to support project administration, evaluation, reporting obligations, and applicable record-retention requirements.',
      ],
    },

    {
      heading: 'Voluntary Participation',
      paragraphs: [
        'Participation in the Teaching for PROWESS Self-Assessment is voluntary.',
        'By submitting information through the platform, participants consent to the collection, storage, and use of their information for the purposes described in this Privacy Notice.',
      ],
    },

    {
      heading: 'Questions',
      paragraphs: [
        'Questions regarding this Privacy Notice or the Teaching for PROWESS Self-Assessment Platform may be directed to the AMATYC project team via amatyc.web.portal@gmail.com.',
      ],
      contact: {
        email: 'amatyc.web.portal@gmail.com',
      },
    },
  ],

  participant_consent: {
    heading: 'Participant Consent',
    instruction:
      'By selecting "I Agree" or by accessing and using the Teaching for PROWESS Self-Assessment Platform, you acknowledge that:',
    acknowledgements: [
      'You have read and understand this Privacy Notice.',
      'You understand who may access your responses.',
      'You understand how your information will be used.',
      'You understand that complete anonymity cannot be guaranteed because institutional implementation teams are small.',
      'You voluntarily consent to the collection, storage, and use of your information for the purposes described above.',
    ],
  },

  actions: {
    agree: {
      label: 'I Agree',
      required_for_consent: true,
    },
    decline: {
      label: 'I Do Not Agree',
    },
  },
};

export const PRIVACY_NOTICE_TITLE = PRIVACY_NOTICE_POPUP.title;
