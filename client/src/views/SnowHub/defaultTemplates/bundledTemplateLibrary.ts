// bundledTemplateLibrary.ts — The CHG and CTASK templates every Toolbox and SNow Wizard install starts with.
//
// To change the set: in the SNow Wizard's "Start from a template" (or SNow Hub → Create CHG → Templates & Defaults),
// press "Download all templates", then paste the whole downloaded all-templates.snow-library.json as the value below.
// Installs pick up templates they have never been offered on their next start (see seedBundledTemplates.ts); nothing a
// user already has is changed.
//
// Current set: the owner's export from GH #529 (2026-12-10) — the two deployment templates and the eight task templates
// they link to. The export's 13 unlinked tasks were older copies of these same tasks and are left out, and the
// Transformers template's PRD task is renamed so it is not confused with the CUC one of the same name.

/** An "export all templates" file, exactly as downloaded (less the unlinked copies noted above). */
export const BUNDLED_TEMPLATE_LIBRARY: unknown = {
  "version": 1,
  "kind": "templateLibrary",
  "templates": [
    {
      "id": "7f6ea494-888d-4bdb-961b-7e402c30cfd0",
      "name": "CUC Standard Deployment",
      "createdAt": "2026-11-19T22:46:09.343Z",
      "chgBasicInfo": {
        "category": "Software",
        "changeType": "standard",
        "environment": "",
        "requestedBy": {
          "sysId": "f70907338321929016817310feaad363",
          "displayName": "Neal, Jeremiah"
        },
        "configItem": {
          "sysId": "f6020f2a93496e50f64fb3fdfaba10f1",
          "displayName": "DMOM Enrollment - EAM Facets Integration - AWS - Production"
        },
        "assignmentGroup": {
          "sysId": "a12cf5dd2bbf9e50e2b4f21a6e91bfd4",
          "displayName": "MA Growth IT - Enrollment Integration Delivery"
        },
        "assignedTo": {
          "sysId": "12994bf78321929016817310feaad372",
          "displayName": "Smith, Michael"
        },
        "changeManager": {
          "sysId": "9869cf378321929016817310feaad3a8",
          "displayName": "Foreman, Renee"
        },
        "tester": {
          "sysId": "85f887ff83ed529016817310feaad3c3",
          "displayName": "Bowman, Tommy"
        },
        "serviceManager": {
          "sysId": "4851b47a83ce9a1016817310feaad37b",
          "displayName": "Burton, Trevon"
        },
        "isExpedited": false
      },
      "chgPlanningAssessment": {
        "impact": "1-High",
        "systemAvailabilityImplication": "c_func",
        "hasBeenTested": "yes",
        "impactedPersonsAware": "userteamval",
        "hasBeenPerformedPreviously": "successful",
        "successProbability": "vcon",
        "canBeBackedOut": "yes"
      },
      "chgPlanningContent": {
        "implementationPlan": "",
        "backoutPlan": "",
        "testPlan": ""
      },
      "shortDescriptionConfig": {
        "application": "",
        "team": "",
        "changeDetailsOverride": ""
      },
      "relEnvironment": {
        "isEnabled": false,
        "plannedStartDate": "",
        "plannedEndDate": "",
        "configItem": {
          "sysId": "7bd07bb8b2faaa50880f412739a053f3",
          "displayName": "DMOM Enrollment - EAM Facets Integration - AWS  - Release"
        },
        "impactedPersonsAware": "",
        "snowEnvironmentValue": "release_nonprod"
      },
      "prdEnvironment": {
        "isEnabled": true,
        "plannedStartDate": "",
        "plannedEndDate": "",
        "configItem": {
          "sysId": "f6020f2a93496e50f64fb3fdfaba10f1",
          "displayName": "DMOM Enrollment - EAM Facets Integration - AWS - Production"
        },
        "impactedPersonsAware": "",
        "snowEnvironmentValue": "production"
      },
      "pfixEnvironment": {
        "isEnabled": false,
        "plannedStartDate": "",
        "plannedEndDate": "",
        "configItem": {
          "sysId": "",
          "displayName": ""
        },
        "impactedPersonsAware": "",
        "snowEnvironmentValue": ""
      },
      "reconcileAutoCtasks": false,
      "ctaskTemplateIds": [
        "86295c4b-2e3e-4c1a-9cc9-1747b2b15865",
        "1f9b1161-27d8-4337-829b-136cc592817d",
        "fc0412f3-6439-4629-8019-4c89060b54d3",
        "f2239606-1a90-473f-be9a-3ffa81fbb51d"
      ]
    },
    {
      "id": "c022e1e3-b0ac-4c1f-9bcc-ae18ab4f8a8e",
      "name": "Transformers Deployment",
      "createdAt": "2026-11-11T11:27:00.171Z",
      "chgBasicInfo": {
        "category": "Software",
        "changeType": "standard",
        "environment": "",
        "requestedBy": {
          "sysId": "f70907338321929016817310feaad363",
          "displayName": "Neal, Jeremiah"
        },
        "configItem": {
          "sysId": "f6020f2a93496e50f64fb3fdfaba10f1",
          "displayName": "DMOM Enrollment - EAM Facets Integration - AWS - Production"
        },
        "assignmentGroup": {
          "sysId": "a12cf5dd2bbf9e50e2b4f21a6e91bfd4",
          "displayName": "MA Growth IT - Enrollment Integration Delivery"
        },
        "assignedTo": {
          "sysId": "12994bf78321929016817310feaad372",
          "displayName": "Smith, Michael"
        },
        "changeManager": {
          "sysId": "9869cf378321929016817310feaad3a8",
          "displayName": "Foreman, Renee"
        },
        "tester": {
          "sysId": "85f887ff83ed529016817310feaad3c3",
          "displayName": "Bowman, Tommy"
        },
        "serviceManager": {
          "sysId": "4851b47a83ce9a1016817310feaad37b",
          "displayName": "Burton, Trevon"
        },
        "isExpedited": false
      },
      "chgPlanningAssessment": {
        "impact": "1-High",
        "systemAvailabilityImplication": "c_func",
        "hasBeenTested": "yes",
        "impactedPersonsAware": "userteamval",
        "hasBeenPerformedPreviously": "successful",
        "successProbability": "vcon",
        "canBeBackedOut": "yes"
      },
      "chgPlanningContent": {
        "implementationPlan": "",
        "backoutPlan": "",
        "testPlan": ""
      },
      "shortDescriptionConfig": {
        "application": "",
        "team": "",
        "changeDetailsOverride": ""
      },
      "relEnvironment": {
        "isEnabled": true,
        "plannedStartDate": "",
        "plannedEndDate": "",
        "configItem": {
          "sysId": "7bd07bb8b2faaa50880f412739a053f3",
          "displayName": "DMOM Enrollment - EAM Facets Integration - AWS  - Release"
        },
        "impactedPersonsAware": "",
        "snowEnvironmentValue": "release_nonprod"
      },
      "prdEnvironment": {
        "isEnabled": true,
        "plannedStartDate": "",
        "plannedEndDate": "",
        "configItem": {
          "sysId": "f6020f2a93496e50f64fb3fdfaba10f1",
          "displayName": "DMOM Enrollment - EAM Facets Integration - AWS - Production"
        },
        "impactedPersonsAware": "",
        "snowEnvironmentValue": "production"
      },
      "pfixEnvironment": {
        "isEnabled": false,
        "plannedStartDate": "",
        "plannedEndDate": "",
        "configItem": {
          "sysId": "",
          "displayName": ""
        },
        "impactedPersonsAware": "",
        "snowEnvironmentValue": ""
      },
      "reconcileAutoCtasks": false,
      "ctaskTemplateIds": [
        "8e87b76e-0bbc-4b66-8522-fe208064d641",
        "03fdd2a5-0311-440f-a369-2eb664f9506d",
        "e518a75f-0ca0-4af6-8073-4ed2765ec698",
        "c7dd3b1d-8900-492a-ac75-f73528f49a11",
        "1f9b1161-27d8-4337-829b-136cc592817d"
      ]
    }
  ],
  "ctaskTemplates": [
    {
      "id": "f2239606-1a90-473f-be9a-3ffa81fbb51d",
      "name": "Technical Checkout - CUC",
      "createdAt": "",
      "shortDescription": "Technical Checkout - CUC",
      "description": "",
      "assignmentGroup": {
        "sysId": "a12cf5dd2bbf9e50e2b4f21a6e91bfd4",
        "displayName": "MA Growth IT - Enrollment Integration Delivery"
      },
      "assignedTo": {
        "sysId": "895947378321929016817310feaad3bc",
        "displayName": "Jordan, John"
      },
      "plannedStartDate": "",
      "plannedEndDate": "",
      "closeNotes": "",
      "changeTaskType": "review",
      "durationEstimates": {
        "implementationMinutes": "30",
        "validationMinutes": "15",
        "backoutMinutes": "15"
      },
      "timelinePlacement": {
        "runMode": "inOrder"
      }
    },
    {
      "id": "fc0412f3-6439-4629-8019-4c89060b54d3",
      "name": "Business Checkout - CUC",
      "createdAt": "",
      "shortDescription": "Business Checkout - CUC",
      "description": "",
      "assignmentGroup": {
        "sysId": "a12cf5dd2bbf9e50e2b4f21a6e91bfd4",
        "displayName": "MA Growth IT - Enrollment Integration Delivery"
      },
      "assignedTo": {
        "sysId": "f8c9437b8321929016817310feaad3e3",
        "displayName": "Phatate, Smita"
      },
      "plannedStartDate": "",
      "plannedEndDate": "",
      "closeNotes": "",
      "changeTaskType": "review",
      "durationEstimates": {
        "implementationMinutes": "45",
        "validationMinutes": "20",
        "backoutMinutes": "15"
      },
      "environmentKeys": [
        "PRD"
      ],
      "timelinePlacement": {
        "runMode": "inOrder"
      }
    },
    {
      "id": "86295c4b-2e3e-4c1a-9cc9-1747b2b15865",
      "name": "Enrollment - AWS - PRD",
      "createdAt": "",
      "shortDescription": "Enrollment - AWS - PRD",
      "description": "",
      "assignmentGroup": {
        "sysId": "862c39dd2bbf9e50e2b4f21a6e91bf99",
        "displayName": "USGov  ST - SCM"
      },
      "assignedTo": {
        "sysId": "",
        "displayName": ""
      },
      "plannedStartDate": "",
      "plannedEndDate": "",
      "closeNotes": "",
      "changeTaskType": "implementation",
      "durationEstimates": {
        "implementationMinutes": "45",
        "validationMinutes": "20",
        "backoutMinutes": "30"
      },
      "environmentKeys": [
        "PRD"
      ],
      "timelinePlacement": {
        "runMode": "inOrder"
      }
    },
    {
      "id": "1f9b1161-27d8-4337-829b-136cc592817d",
      "name": "Prod Support Awareness - Enrollment Release",
      "createdAt": "",
      "shortDescription": "Prod Support Awareness - Enrollment Release",
      "description": "",
      "assignmentGroup": {
        "sysId": "a12cf5dd2bbf9e50e2b4f21a6e91bfd4",
        "displayName": "MA Growth IT - Enrollment Integration Delivery"
      },
      "assignedTo": {
        "sysId": "12994bf78321929016817310feaad372",
        "displayName": "Smith, Michael"
      },
      "plannedStartDate": "",
      "plannedEndDate": "",
      "closeNotes": "",
      "changeTaskType": "implementation",
      "durationEstimates": {
        "implementationMinutes": "5",
        "validationMinutes": "5",
        "backoutMinutes": "5"
      },
      "timelinePlacement": {
        "runMode": "wholeWindow"
      }
    },
    {
      "id": "c7dd3b1d-8900-492a-ac75-f73528f49a11",
      "name": "Business Checkout - Transformers",
      "createdAt": "",
      "shortDescription": "Business Checkout - Transformers",
      "description": "",
      "assignmentGroup": {
        "sysId": "a12cf5dd2bbf9e50e2b4f21a6e91bfd4",
        "displayName": "MA Growth IT - Enrollment Integration Delivery"
      },
      "assignedTo": {
        "sysId": "2709c3338321929016817310feaad3b2",
        "displayName": "Watkins, Jennifer"
      },
      "plannedStartDate": "",
      "plannedEndDate": "",
      "closeNotes": "",
      "changeTaskType": "review",
      "durationEstimates": {
        "implementationMinutes": "30",
        "validationMinutes": "15",
        "backoutMinutes": "15"
      },
      "environmentKeys": [
        "PRD"
      ]
    },
    {
      "id": "e518a75f-0ca0-4af6-8073-4ed2765ec698",
      "name": "Enrollment - AWS - PRD - Transformers",
      "createdAt": "",
      "shortDescription": "Enrollment - AWS - PRD",
      "description": "",
      "assignmentGroup": {
        "sysId": "862c39dd2bbf9e50e2b4f21a6e91bf99",
        "displayName": "USGov  ST - SCM"
      },
      "assignedTo": {
        "sysId": "",
        "displayName": ""
      },
      "plannedStartDate": "",
      "plannedEndDate": "",
      "closeNotes": "",
      "changeTaskType": "implementation",
      "durationEstimates": {
        "implementationMinutes": "30",
        "validationMinutes": "15",
        "backoutMinutes": "20"
      },
      "environmentKeys": [
        "PRD"
      ]
    },
    {
      "id": "03fdd2a5-0311-440f-a369-2eb664f9506d",
      "name": "Technical Checkout - Transformers",
      "createdAt": "",
      "shortDescription": "Technical Checkout - Transformers",
      "description": "",
      "assignmentGroup": {
        "sysId": "a12cf5dd2bbf9e50e2b4f21a6e91bfd4",
        "displayName": "MA Growth IT - Enrollment Integration Delivery"
      },
      "assignedTo": {
        "sysId": "cb59cb378321929016817310feaad3a2",
        "displayName": "Sabne, Sidhant"
      },
      "plannedStartDate": "",
      "plannedEndDate": "",
      "closeNotes": "",
      "changeTaskType": "review",
      "durationEstimates": {
        "implementationMinutes": "15",
        "validationMinutes": "15",
        "backoutMinutes": "10"
      },
      "environmentKeys": [
        "REL",
        "PRD"
      ]
    },
    {
      "id": "8e87b76e-0bbc-4b66-8522-fe208064d641",
      "name": "Enrollment - AWS - REL",
      "createdAt": "",
      "shortDescription": "Enrollment - AWS - REL",
      "description": "",
      "assignmentGroup": {
        "sysId": "862c39dd2bbf9e50e2b4f21a6e91bf99",
        "displayName": "USGov  ST - SCM"
      },
      "assignedTo": {
        "sysId": "",
        "displayName": ""
      },
      "plannedStartDate": "",
      "plannedEndDate": "",
      "closeNotes": "",
      "changeTaskType": "implementation",
      "durationEstimates": {
        "implementationMinutes": "30",
        "validationMinutes": "15",
        "backoutMinutes": "20"
      },
      "environmentKeys": [
        "REL"
      ]
    }
  ]
};
