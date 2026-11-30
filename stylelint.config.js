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
};
