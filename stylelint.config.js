export default {
  rules: {
    "declaration-property-value-disallowed-list": [
      {
        "/^(scroll-)?(margin|padding)(-[a-z-]+)?$|^(row-gap|column-gap|gap)$/": [
          "/(?<![\\w.])(?!2px\\b)\\d*\\.?\\d+px\\b/",
        ],
      },
    ],
  },
  overrides: [
    {
      files: [
        "packages/app/src/renderer/screens/**/*.css",
        "packages/app/src/renderer/components/**/*.css",
      ],
      rules: {
        "property-disallowed-list": [
          "/^--/",
          "color",
          "/^background(-[a-z-]+)?$/",
          "border",
          "/^border(-[a-z-]+)?$/",
          "outline",
          "/^outline(-[a-z-]+)?$/",
          "box-shadow",
          "text-shadow",
          "fill",
          "stroke",
          "/^stroke(-[a-z-]+)?$/",
          "font",
          "/^font(-[a-z-]+)?$/",
          "line-height",
          "letter-spacing",
          "text-transform",
          "text-decoration",
          "/^text-decoration(-[a-z-]+)?$/",
          "caret-color",
          "accent-color",
          "/^(scroll-)?(margin|padding)(-[a-z-]+)?$/",
          "gap",
          "/^(row|column)-gap$/",
          "inset",
          "/^inset(-[a-z-]+)?$/",
          "top",
          "right",
          "bottom",
          "left",
        ],
      },
    },
    {
      files: ["packages/app/src/renderer/screens/Editors.module.css"],
      rules: {
        "property-disallowed-list": null,
      },
    },
  ],
};
