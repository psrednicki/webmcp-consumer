// Where this extension keeps the two files that go into pages. `scripts/vendor.js` copies them from the package.
// Put them in the root of your extension and you need none of this: the library looks for them there.
export const files = {
  libraryFile: 'vendor/webmcp-consumer/webmcp-consumer.iife.js',
  contentFile: 'vendor/webmcp-consumer/webmcp-consumer.content.js',
};
