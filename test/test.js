import { TestKit } from 'testkit'
import { errors } from './errors.js'
import { credentialsAndCookies } from './credentials.js'

// create context:
let c = {
  env: process.env,
}
// create TestKit
let testKit = new TestKit(c, [errors, credentialsAndCookies])
// run
await testKit.run()
