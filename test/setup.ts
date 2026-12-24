import { GlobalRegistrator } from "@happy-dom/global-registrator";
import "fake-indexeddb/auto";

// happy-dom defaults to about:blank, whose baseURI is not a valid URL
// base; a real browser always has one.
GlobalRegistrator.register({ url: "http://localhost/" });
