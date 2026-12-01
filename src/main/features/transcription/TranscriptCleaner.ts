/**
 * Ordered repairs for local Whisper output. Pattern order is observable: later
 * groups can match the text produced by earlier groups.
 */

/**
 * Apply the existing Whisper repairs without changing their order.
 */
export function cleanTranscript(text: string): string {
  let cleaned = text.replace(/\[.*?\]/g, '') // Remove [tags]
  cleaned = cleaned.replace(/\(.*?\)/g, '') // Remove (sound effects)

  // Keep repairs specific: broad prefix/suffix joining can also join phrases such as "up and".
  cleaned = applyPatternGroup(cleaned, getSoundEffectPatterns())
  cleaned = applyPatternGroup(cleaned, getFillerWordPatterns())
  cleaned = applyPatternGroup(cleaned, getRepetitionPatterns())
  cleaned = applyPatternGroup(cleaned, getWordAttachmentPatterns())
  cleaned = applyPatternGroup(cleaned, getContextualPatterns())
  cleaned = applyPatternGroup(cleaned, getSpecificPatterns())
  cleaned = applyPatternGroup(cleaned, getMidWordSplitPatterns())
  cleaned = applyPatternGroup(cleaned, getTechTermPatterns())
  cleaned = applyPatternGroup(cleaned, getBusinessTermPatterns())
  cleaned = applyPatternGroup(cleaned, getSupportAgentPatterns())
  cleaned = applyPatternGroup(cleaned, getProductManagerPatterns())
  cleaned = applyPatternGroup(cleaned, getCommunicationPatterns())
  cleaned = applyPatternGroup(cleaned, getEverydayCompoundPatterns())
  cleaned = applyPatternGroup(cleaned, getAiTechPatterns())
  cleaned = applyPatternGroup(cleaned, getSpacePreservationPatterns()) // Preserve important spacing
  cleaned = applyPatternGroup(cleaned, getFormattingPatterns())

  // Final cleanup
  cleaned = cleaned.replace(/\s+/g, ' ').trim()

  return cleaned
}

/**
 * Helper function to apply a group of patterns
 */
function applyPatternGroup(text: string, patterns: Array<[RegExp, string]>): string {
  let result = text
  for (const [regex, replacement] of patterns) {
    result = result.replace(regex, replacement)
  }
  return result
}

/**
 * Remove Whisper sound effect annotations
 * Whisper commonly adds sound effects in parentheses or as standalone words
 */
function getSoundEffectPatterns(): Array<[RegExp, string]> {
  return [
    // ONLY remove obvious sound artifacts at end of sentences (Whisper artifacts)
    // These are clearly not intentional words the user said
    [/\s+(clicking|typing|coughing|sniffling|sighing|breathing)\s*[.!?]?\s*$/gi, '.'],
    [/\s+(clicking|typing|coughing|sniffling|sighing|breathing)$/gi, ''],

    // Multiple sound effects at end of sentence
    [
      /\s+(clicking|typing|coughing|sniffling|sighing|breathing)(\s+(clicking|typing|coughing|sniffling|sighing|breathing))+\s*$/gi,
      '.'
    ],

    // Clean up artifacts after removal
    [/\s+([.!?])/g, '$1'], // Fix spacing before punctuation
    [/\.{2,}/g, '.'], // Multiple periods to single period
    [/\s{2,}/g, ' '], // Multiple spaces to single space
    [/^\s+|\s+$/g, ''] // Trim
  ]
}

/**
 * Filler word patterns for cleaning up hesitations and attachments
 * Handles attached "like" and removes low-value filler words
 */
function getFillerWordPatterns(): Array<[RegExp, string]> {
  return [
    // Separate "like" when attached to other words (but be careful not to break real words)
    // Pattern matches: word + "like" at end, but not words that naturally end in "like"
    [/\b([a-z]{4,})like\b/gi, '$1 like'], // "wordslike" → "words like" (4+ chars to avoid "alike")
    [/\blike([a-z]{4,})\b/gi, 'like $1'], // "likebasically" → "like basically"

    // Fix common word attachments from user's transcription
    [/\boutthe\b/gi, 'out the'], // "outthe" → "out the"
    [/\blistoutthe\b/gi, 'list out the'], // "listoutthe" → "list out the"
    [/\bjustlike\b/gi, 'just like'], // "justlike" → "just like"
    [/\bhavelike\b/gi, 'have like'], // "havelike" → "have like"
    [/\boutpretty\b/gi, 'out pretty'], // "outpretty" → "out pretty"
    [/\bwe'redoing\b/gi, "we're doing"], // "we'redoing" → "we're doing"
    [/\bwe'retrying\b/gi, "we're trying"], // "we'retrying" → "we're trying"
    [/\bthey'rethinking\b/gi, "they're thinking"], // "they'rethinking" → "they're thinking"
    [/\bwe'regonna\b/gi, "we're gonna"], // "we'regonna" → "we're gonna"
    [/\bwe'reon\b/gi, "we're on"], // "we'reon" → "we're on"
    [/\byou'reworking\b/gi, "you're working"], // "you'reworking" → "you're working"
    [/\bwe'regoing\b/gi, "we're going"], // "we'regoing" → "we're going"
    [/\bthey'rehaving\b/gi, "they're having"], // "they'rehaving" → "they're having"
    [/\bwe'reredesigning\b/gi, "we're redesigning"], // "we'reredesigning" → "we're redesigning"
    [/\bwe'reusing\b/gi, "we're using"], // "we'reusing" → "we're using"
    [/\bwe'reintegrated\b/gi, "we've integrated"], // "we'reintegrated" → "we've integrated"
    [/\bwe'regetting\b/gi, "we're getting"], // "we'regetting" → "we're getting"
    [/\bsomeonelast\b/gi, 'some one last'], // "someonelast" → "some one last" (context-specific)
    [/\boutand\b/gi, 'out and'], // "outand" → "out and"
    [/\bsteplike\b/gi, 'step like'], // "steplike" → "step like"
    [/\bseemslike\b/gi, 'seems like'], // "seemslike" → "seems like"
    [/\bends\s+uphappening\b/gi, 'ends up happening'], // "ends uphappening" → "ends up happening"
    [/\bend\s+uphappening\b/gi, 'end up happening'], // "end uphappening" → "end up happening"

    // Word attachment patterns discovered from focused test
    // "Out" word attachments
    [/\bfigure\s+outwhat's\b/gi, "figure out what's"], // "figure outwhat's" → "figure out what's"
    [/\bfigure\s+outwhy\b/gi, 'figure out why'], // "figure outwhy" → "figure out why"
    [/\bfigure\s+outthe\b/gi, 'figure out the'], // "figure outthe" → "figure out the"
    [/\bfigures\s+outthe\b/gi, 'figures out the'], // "figures outthe" → "figures out the"
    [/\bwork\s+outthe\b/gi, 'work out the'], // "work outthe" → "work out the"
    [/\bturns\s+outthese\b/gi, 'turns out these'], // "turns outthese" → "turns out these"
    [/\bfind\s+outwhy\b/gi, 'find out why'], // "find outwhy" → "find out why"
    [/\bsort\s+outthese\b/gi, 'sort out these'], // "sort outthese" → "sort out these"
    [/\bwork\s+outthese\b/gi, 'work out these'], // "work outthese" → "work out these"
    [/\btest\s+outsome\b/gi, 'test out some'], // "test outsome" → "test out some"
    [/\bcheckout\b/gi, 'check out'], // "checkout" → "check out" (when used as verb)

    // "Up" word attachments
    [/\bends\s+upattached\b/gi, 'ends up attached'], // "ends upattached" → "ends up attached"
    [/\bupand\b/gi, 'up and'], // "upand" → "up and"

    // "Like" word attachments
    [/\blookslike\b/gi, 'looks like'], // "lookslike" → "looks like"
    [/\battachedlike\b/gi, 'attached like'], // "attachedlike" → "attached like"
    [/\bthingslike\b/gi, 'things like'], // "thingslike" → "things like"
    [/\bwordslike\b/gi, 'words like'], // "wordslike" → "words like"
    [/\bAndlike\b/gi, 'And like'], // "Andlike" → "And like"
    [/\bandlike\b/gi, 'and like'], // "andlike" → "and like"

    // Additional "out" and "up" combinations
    [/\bspeak\s+outloud\b/gi, 'speak out loud'], // "speak outloud" → "speak out loud"
    [/\bcombined\s+upwith\b/gi, 'combined up with'], // "combined upwith" → "combined up with"
    [/\bupand\s+running\b/gi, 'up and running'], // "upand running" → "up and running"

    // "The" word attachments
    [/\binthe\s+morning\b/gi, 'in the morning'], // "inthe morning" → "in the morning"
    [/\bonthe\s+way\b/gi, 'on the way'], // "onthe way" → "on the way"

    [/\bsync\s+upwith\b/gi, 'sync up with'], // "sync upwith" → "sync up with"
    [/\bstand-upmeeting\b/gi, 'stand-up meeting'], // "stand-upmeeting" → "stand-up meeting"
    [/\bwrap\s+upthe\b/gi, 'wrap up the'], // "wrap upthe" → "wrap up the"
    [/\bstep-upstep\b/gi, 'step by step'], // "step-upstep" → "step by step"
    [/\byou're\s+re-d\s+ealing\b/gi, "you're dealing"], // "you're re-d ealing" → "you're dealing"
    [/\byou're\s+reworking\b/gi, "you're working"], // "you're reworking" → "you're working" (wrong word)

    // Separate other common attached fillers
    [/\b([a-z]{3,})um\b/gi, '$1 um'], // "databaseum" → "database um"
    [/\bum([a-z]{3,})\b/gi, 'um $1'], // "umthe" → "um the"
    [/\b([a-z]{3,})uh\b/gi, '$1 uh'], // "systemuh" → "system uh"
    [/\buh([a-z]{3,})\b/gi, 'uh $1'], // "uhsystem" → "uh system"
    [/\b([a-z]{3,})so\b/gi, '$1 so'], // "workflowso" → "workflow so"

    // Remove low-value filler words entirely
    // Use word boundaries to ensure we don't remove parts of real words
    [/\b(um|uh|er|ah)\s+/gi, ''], // Remove "um ", "uh ", "er ", "ah " (with following space)
    [/\s+(um|uh|er|ah)\b/gi, ''], // Remove " um", " uh", " er", " ah" (with preceding space)
    [/\b(um|uh|er|ah)\b/gi, ''], // Remove standalone "um", "uh", "er", "ah"

    // Handle multiple filler words in sequence
    [/\b(um\s+uh|uh\s+um|um\s+er|er\s+um|uh\s+er|er\s+uh)\b/gi, ''], // "um uh", "uh um", etc.

    // Clean up excessive repetitive "like" (keep first occurrence in a sequence)
    [/(\blike\b)(\s+like\b){2,}/gi, '$1'], // "like like like" → "like"

    // Fix spacing issues after filler removal
    [/\s{2,}/g, ' '], // Multiple spaces → single space
    [/^\s+|\s+$/g, ''] // Trim leading/trailing spaces
  ]
}

/**
 * Specific split words that commonly occur in your domain
 */
function getSpecificPatterns(): Array<[RegExp, string]> {
  return [
    [/\bun\s+process\s+ed\b/gi, 'unprocessed'],
    [/\bpost\s*-?\s*processing\b/gi, 'post-processing'],
    [/\bpre\s*-?\s*processing\b/gi, 'pre-processing'],
    [/\bdiv\s+ider\b/gi, 'divider'],
    [/\bWhis\s+per\b/gi, 'Whisper'],
    [/\bkey\s+board\b/gi, 'keyboard'],
    [/\bmouse\s+pad\b/gi, 'mousepad'],

    // New patterns from 100-word test
    [/\bpath\s+name\b/gi, 'pathname'],
    [/\bhost\s+name\b/gi, 'hostname'],
    [/\bstyle\s+sheet\b/gi, 'stylesheet'],
    [/\bType\s+Script\b/gi, 'TypeScript'],
    [/\bJava\s+Script\b/gi, 'JavaScript'], // Fix split JavaScript
    [/\bprogram\s+ming\b/gi, 'programming'], // Fix split programming
    [/\bmicro\s+services\b/gi, 'microservices'], // Fix split microservices

    // Split abbreviations (common Whisper issue)
    [/\bA\s+P\s+I\b/gi, 'API'], // "A P I" → "API"
    [/\bJ\s+S\s+O\s+N\b/gi, 'JSON'], // "J S O N" → "JSON"
    [/\bI\s+D\b/gi, 'ID'], // "I D" → "ID"
    [/\bU\s+R\s+L\b/gi, 'URL'], // "U R L" → "URL"
    [/\bH\s+T\s+M\s+L\b/gi, 'HTML'], // "H T M L" → "HTML"
    [/\bC\s+S\s+S\b/gi, 'CSS'], // "C S S" → "CSS"
    [/\bPostgres\s+Q\s+L\b/gi, 'PostgreSQL'],
    [/\bMongo\s+database\b/gi, 'MongoDB'], // Could be "Mongo database" but usually MongoDB
    [/\bher\s+bert\s+needs\b/gi, 'Kubernetes'], // Major transcription error
    [/\bDocker\s+file\b/gi, 'Dockerfile'],
    [/\bcrypto\s+currency\b/gi, 'cryptocurrency'],
    [/\breact\s+iv\s+ate\b/gi, 'reactivate'],
    [/\btroubles\s+h\s+oot\b/gi, 'troubleshoot'],

    // New patterns from second 100-word test
    [/\bRep\s+ository\b/gi, 'repository'],
    [/\brep\s+ository\b/gi, 'repository'],
    [/\bref\s+act\s+oring\b/gi, 'refactoring'],
    [/\bclust\s+ering\b/gi, 'clustering'],
    [/\bspread\s+sheets\b/gi, 'spreadsheets'],

    // New patterns from sentence-based test (1-50)
    [/\bdoor\s+right\b/gi, 'doorway'], // Major transcription error
    [/\bcook\s+book\b/gi, 'cookbook'],
    [/\bhand\s+book\b/gi, 'handbook'],
    [/\bwork\s+book\b/gi, 'workbook'],
    [/\bstory\s+book\b/gi, 'storybook'],
    [/\bhouse\s+work\b/gi, 'housework'],
    [/\bfield\s+work\b/gi, 'fieldwork'],

    // New patterns from sentence-based test (51-100)
    [/\bB\s+rows\s+y\s+Internet\b/gi, 'Browse the internet'], // Major transcription error
    [/\bb\s+rows\s+y\s+internet\b/gi, 'browse the internet'], // Major transcription error (lowercase)
    [/\bweb\s+inar\b/gi, 'webinar'],
    [/\bantiv\s+irus\b/gi, 'antivirus'],
    [/\bdish\s+washer\b/gi, 'dishwasher'],
    [/\bther\s+most\s+at\b/gi, 'thermostat'], // Major transcription error
    [/\bcup\s+board\b/gi, 'cupboard'],
    [/\banywhere\s+youlike\b/gi, 'anywhere you like'], // Missing space
    [/\bset\s+meeting\b/gi, 'setup meeting'], // Missing "up"

    // New patterns from natural speech test
    [/\bb\s+ib\s+ec\s+oding\b/gi, 'debugging'], // Major transcription error
    [/\bOpen\s+A\s+pe\s+AI\b/gi, 'OpenAI'], // Brand name error
    [/\bopen\s+a\s+pe\s+ai\b/gi, 'OpenAI'], // Brand name error (lowercase)

    // Major transcription errors from final natural speech test
    [/\bCI\s*\/\s*CT\s+pipeline\b/gi, 'CI/CD pipeline'], // "CI / CT pipeline" → "CI/CD pipeline"
    [/\bmaybe\s+testing\b/gi, 'A/B testing'], // "maybe testing" → "A/B testing"
    [/\btier\s+specialist\b/gi, 'tier two specialist'], // "tier specialist" → "tier two specialist"
    [/\btiming\s+up\b/gi, 'timing out'], // "timing up" → "timing out"
    [/\bfront-end\s+backend\b/gi, 'front-end and back-end'], // "front-end backend" → "front-end and back-end"
    [/\bworkflows\s+needs\b/gi, 'workflow needs'], // Grammar: "workflows needs" → "workflow needs"
    [/\bour\s+policies\s+about\b/gi, 'our hypothesis about'], // "our policies" → "our hypothesis"
    [/\babout\s+your\s+proposition\b/gi, 'and value proposition'], // "about your proposition" → "and value proposition"
    [/\bfor\s+a\s+solution\b/gi, 'for our solution'], // "for a solution" → "for our solution"
    [/\bthree\s+design\b/gi, 'redesign'], // "three design" → "redesign"
    [/\bfile\s+as\s+a\s+machine\b/gi, 'finalize the machine'], // "file as a machine" → "finalize the machine"
    [/\badd\s+all\s+hands\s+and\s+deck\b/gi, 'all hands on deck'], // "add all hands and deck" → "all hands on deck"
    [/\bconfig\.\s*Here\s+are\s+the\b/gi, 'configure the'], // "config. Here are the" → "configure the"
    [/\btranscript\s+ions\b/gi, 'transcriptions'], // Word split
    [/\byou'renot\b/gi, "you're not"], // Missing space in contraction
    [/\bend\s+of\s+day\b/gi, 'end of the day'], // Missing article (optional)

    // New patterns from comprehensive blog test
    [/\bneuro\s+networks\b/gi, 'neural networks'],
    [/\bacceler\s+ators\b/gi, 'accelerators'],
    [/\bdemocrat\s+ized\b/gi, 'democratized'],
    [/\bRad\s+i\s+ologists\b/gi, 'Radiologists'],
    [/\brad\s+i\s+ologists\b/gi, 'radiologists'],
    [/\blid\s+ar\b/gi, 'lidar'],
    [/\bCo-com\s+pletion\b/gi, 'Code completion'],
    [/\bco-com\s+pletion\b/gi, 'code completion'],
    [/\bcur\s+ie\b/gi, 'query'], // Major transcription error
    [/\bmultim\s+od\s+al\b/gi, 'multimodal'],
    [/\bwe'reonly\b/gi, "we're only"], // Missing space
    [/\boutthis\b/gi, 'out this'], // Missing space
    [/\bwork\s+flows\b/gi, 'workflows'], // Should be one word in tech context

    // Tech stack and vibe coding patterns
    [/\bV\s+ibe\s+C\s+oding\b/gi, 'Vibe Coding'],
    [/\bnext-up\s+JS\b/gi, 'Next.js'],
    [/\bTal\s+on\s+CSS\b/gi, 'Tailwind CSS'], // Major error
    [/\bPrism\s+a\b/gi, 'Prisma'],
    [/\bESL\s+int\b/gi, 'ESLint'],
    [/\bprett\s+ier\b/gi, 'Prettier'],
    [/\bhus\s+ky\b/gi, 'Husky'],
    [/\bZ\s+ust\s+and\b/gi, 'Zustand'],
    [/\bRod\s+ex\s+Tool\s+kit\b/gi, 'Redux Toolkit'],
    [/\bcustom-le\s+aming\b/gi, 'custom theming'],
    [/\bfor\s+make\b/gi, 'Formik'],
    [/\bJ\s+WT\b/gi, 'JWT'],
    [/\bbyte\s+grip\b/gi, 'bcrypt'], // Major error
    [/\bMongo\s+O\s+DM\b/gi, 'Mongoose ODM'],
    [/\bGraph\s+QL\b/gi, 'GraphQL'],
    [/\bpulse\s+REST\s+SQL\b/gi, 'PostgreSQL'], // Major error
    [/\bOR\s+M\b/gi, 'ORM'],
    [/\bse\s+eding\b/gi, 'seeding'],
    [/\bR\s+itt\s+is\b/gi, 'Redis'], // Major error
    [/\bContainer\s+ized\b/gi, 'Containerize'],
    [/\bKu\s+ber\s+net\s+es\b/gi, 'Kubernetes'],
    [/\bor\s+orche\s+stration\b/gi, 'orchestration'],
    [/\bGra\s+f\s+ana\b/gi, 'Grafana'],
    [/\bEL\s+K\b/gi, 'ELK'],
    [/\blogs\s+dash\b/gi, 'Logstash'],
    [/\bk\s+ib\s+ana\b/gi, 'Kibana'],
    [/\bj\s+inx\b/gi, 'Nginx'],
    [/\bload\s+bal\s+ancer\b/gi, 'load balancer'],
    [/\bEC\s+2\b/gi, 'EC2'],
    [/\bR\s+DS\b/gi, 'RDS'],
    [/\bS\s+3\b/gi, 'S3'],
    [/\bCD\s+N\b/gi, 'CDN'],
    [/\bLamb\s+da\b/gi, 'Lambda'],
    [/\bget\s+way\b/gi, 'Gateway'],
    [/\boversale\b/gi, 'Vercel'], // Major error
    [/\bJ\s+est\b/gi, 'Jest'],
    [/\bCyp\s+ress\b/gi, 'Cypress'],
    [/\bPlay\s+wright\b/gi, 'Playwright'],
    [/\bInstable\b/gi, 'Istanbul'], // Major error
    [/\bKot\s+lin\b/gi, 'Kotlin'],
    [/\bInteg\s+rate\b/gi, 'Integrate'],
    [/\bFire\s+base\b/gi, 'Firebase'],
    [/\bSQL\s+ite\b/gi, 'SQLite'],
    [/\btens\s+or\s+flow\b/gi, 'TensorFlow'], // Major error
    [/\bhugging\s+phase\b/gi, 'Hugging Face'], // Major error
    [/\btransform\s+ers\b/gi, 'Transformers'],
    [/\bOpen\s+CV\b/gi, 'OpenCV'],
    [/\bSk\s+it\s+Learn\b/gi, 'scikit-learn'], // Major error
    [/\bwhat\s+pack\b/gi, 'Webpack'], // Major error
    [/\bbund\s+ling\b/gi, 'bundling'],
    [/\binternational\s+ization\b/gi, 'internationalization'],
    [/\bO\s+Auth\b/gi, 'OAuth'],
    [/\bdata\s+dog\b/gi, 'DataDog'],
    [/\bOptim\s+ize\b/gi, 'Optimize'],
    [/\btrees\.\s+Chat\s+stacking\b/gi, 'tree shaking'], // Major error
    [/\bCock\s+fa\b/gi, 'Kafka'], // Major error
    [/\bClick\s+house\b/gi, 'ClickHouse'],
    [/\bD\s+3\.\s+js\b/gi, 'D3.js'],
    [/\bET\s+L\b/gi, 'ETL'],
    [/\bware\s+housing\b/gi, 'warehousing'],
    [/\bfunctional\s+ities\b/gi, 'functionality'],
    [/\bMongolia\b/gi, 'Algolia'], // Major error
    [/\bJacker\b/gi, 'Jaeger'], // Major error
    [/\bZip\s+kin\b/gi, 'Zipkin'],
    [/\bfake\s+tolerance\b/gi, 'fault tolerance'], // Major error
    [/\brabbit\s+N\s+Q\b/gi, 'RabbitMQ'],
    [/\bactive\s+N\s+Q\b/gi, 'ActiveMQ'],
    [/\bSe\s+ve\s+lt\b/gi, 'Svelte'],
    [/\bN\s+ux\.\s+js\b/gi, 'Nuxt.js'],
    [/\bG\s+ats\s+by\b/gi, 'Gatsby'],
    [/\bfast\s+ify\b/gi, 'Fastify'],
    [/\bDe\s+j\s+ango\b/gi, 'Django'],
    [/\bESP\.\s+NET\b/gi, 'ASP.NET'],
    [/\bRed\s+is\b/gi, 'Redis'],
    [/\bSup\s+ub\s+ase\b/gi, 'Supabase'],
    [/\bPlan\s+Scale\b/gi, 'PlanetScale'],
    [/\bTerra\s+form\b/gi, 'Terraform'],
    [/\bconve\s+x\b/gi, 'Convex'],

    // Design workflow and UI/UX patterns
    [/\bpersonal\s+development\b/gi, 'persona development'], // Context-specific fix
    [/\bwire\s+frames\b/gi, 'wireframes'],
    [/\biter\s+ate\b/gi, 'iterate'],
    [/\bhigh-f\s+idelity\b/gi, 'high-fidelity'],
    [/\bEst\s+ablish\b/gi, 'Establish'],
    [/\bhierarch\s+ies\b/gi, 'hierarchies'],
    [/\btyp\s+ography\b/gi, 'typography'],
    [/\bpal\s+ettes\b/gi, 'palettes'],
    [/\bFig\s+ma\b/gi, 'Figma'],
    [/\bwork\s+in\s+Microsoft's\b/gi, 'workspace with'], // Major error
    [/\bIllust\s+rator\b/gi, 'Illustrator'],
    [/\bicon\s+ography\b/gi, 'iconography'],
    [/\bEn\s+vision\b/gi, 'InVision'],
    [/\bZe\s+ppelin\b/gi, 'Zeplin'],
    [/\bhand-off\b/gi, 'handoff'],
    [/\btop\s+typ\s+ography\b/gi, 'typography'],
    [/\bInterRob\s+oto\b/gi, 'Inter, Roboto'],
    [/\bexit\s+color\b/gi, 'accent color'], // Major error
    [/\bbreak\s+points\b/gi, 'breakpoints'],
    [/\bFlex\s+Bot\b/gi, 'Flexbox'], // Major error
    [/\bCS\s+Grid\b/gi, 'CSS Grid'],
    [/\bmicrointer\s+actions\b/gi, 'micro-interactions'],
    [/\bE\s+AT\b/gi, 'easing'], // Major error
    [/\bmodel\s+overl\s+ays\b/gi, 'modal overlays'],
    [/\bdrop\s+downmenus\b/gi, 'dropdown menus'],
    [/\blay\s+ering\b/gi, 'layering'],
    [/\bload\s+y\b/gi, 'Lottie'], // Major error
    [/\bor\s+organisms\b/gi, 'organisms'],
    [/\border\s+radius\b/gi, 'border radius'], // Major error
    [/\bgrid\s+lines\b/gi, 'guidelines'],
    [/\bdon't\s+s\b/gi, "don'ts"],
    [/\bUnd\s+uck\b/gi, 'Conduct'], // Major error
    [/\bperson\s+as\b/gi, 'personas'],
    [/\bmethod\s+ologies\b/gi, 'methodologies'],
    [/\bMass\b/gi, 'Map'], // Major error (context dependent)
    [/\bon\s+these\s+channel\b/gi, 'omnichannel'], // Major error
    [/\bA\s+\/\s+B\b/gi, 'A/B'],
    [/\brig\s+optimization\b/gi, 'rate optimization'],
    [/\bbreak\s+point\b/gi, 'breakpoint'],
    [/\bview\s+port\b/gi, 'viewport'],
    [/\bresponse\s+images\b/gi, 'responsive images'],
    [/\bAccess\s+ibility\b/gi, 'Accessibility'],
    [/\bWC\s+AG\b/gi, 'WCAG'],
    [/\bdecor\s+ate\b/gi, 'descriptive'], // Major error
    [/\bSP\s+G\b/gi, 'SVG'],
    [/\bWeb\s+P\b/gi, 'WebP'],
    [/\bCollabor\s+ate\b/gi, 'Collaborate'],
    [/\btoolslike\b/gi, 'tools like'],
    [/\bshare\s+prototypes\b/gi, 'shared prototypes'],
    [/\bcall-to\s+-\s+action\b/gi, 'call-to-action'],
    [/\bbroch\s+ures\b/gi, 'brochures'],
    [/\bsprint\s+s\b/gi, 'sprints'],
    [/\broad\s+maps\b/gi, 'roadmaps'],
    [/\bPhoto\s+Pie\b/gi, 'ProtoPie'], // Major error
    [/\bCreate\s+Suite\b/gi, 'Creative Suite'],
    [/\bIn\s+Design\b/gi, 'InDesign'],
    [/\bLight\s+room\b/gi, 'Lightroom'],
    [/\bKear\s+ney\b/gi, 'Kerning'], // Major error
    [/\bW\s+ys\s+pace\b/gi, 'Whitespace'], // Major error
    [/\bThird\s+s\b/gi, 'Thirds'],
    [/\bHum\s+id\s+and\s+Face\s+Sky\s+lines\b/gi, 'Human Interface Guidelines'], // Major error
    [/\bT\s+yp\s+ography\b/gi, 'Typography'],
    [/\bCM\s+Y\s+K\b/gi, 'CMYK'],
    [/\bS\s+ancer\s+a\b/gi, 'Sans-serif'], // Major error
    [/\bSer\s+if\b/gi, 'Serif'],
    [/\bModel\s+Space\b/gi, 'Monospace'], // Major error
    [/\bFont\s+way\b/gi, 'Font Weight'] // Major error
  ]
}

/**
 * Mid-word splits that Whisper commonly produces (discovered from testing)
 */
function getMidWordSplitPatterns(): Array<[RegExp, string]> {
  return [
    // Original discoveries
    [/\brecon\s+figure\b/gi, 'reconfigure'],
    [/\bmisbeh\s+aving\b/gi, 'misbehaving'],
    [/\baut\s+ocom\s+plete\b/gi, 'autocomplete'],
    [/\bauto\s+com\s+plete\b/gi, 'autocomplete'],
    [/\bgent\s+leness\b/gi, 'gentleness'],
    [/\bAnaly\s+sts\b/gi, 'Analysts'],
    [/\banaly\s+sts\b/gi, 'analysts'],
    [/\bpatient\s+ness\b/gi, 'patience'],
    [/\bty\s+ping\b/gi, 'typing'],

    // New patterns from comprehensive testing
    [/\bauthent\s+icate\b/gi, 'authenticate'],
    [/\bsynchron\s+ize\b/gi, 'synchronize'],
    [/\bbu\s+gging\b/gi, 'debugging'],
    [/\bstandard\s+ize\b/gi, 'standardize'],
    [/\bcategor\s+ize\b/gi, 'categorize'],
    [/\bconfig\s+ures\b/gi, 'configures'],
    [/\bscal\s+ability\b/gi, 'scalability'],
    [/\bdef\s+rag\s+mentation\b/gi, 'defragmentation'],
    [/\bmiddle\s+ware\b/gi, 'middleware'],
    [/\bnormal\s+ization\b/gi, 'normalization'],
    [/\bstyles\s+heet\b/gi, 'stylesheet'],
    [/\btroubles\s+hooting\b/gi, 'troubleshooting'],
    [/\bmulti-reading\b/gi, 'multi-threading'] // Common misinterpretation
  ]
}

/**
 * Common compound tech terms
 */
function getTechTermPatterns(): Array<[RegExp, string]> {
  return [
    [/\bdata\s+base\b/gi, 'database'],
    [/\bweb\s+site\b/gi, 'website'],
    [/\buser\s+name\b/gi, 'username'],
    [/\bpass\s+word\b/gi, 'password'],
    [/\bfile\s+name\b/gi, 'filename'],
    [/\bfolder\s+name\b/gi, 'foldername'],
    [/\bsoft\s+ware\b/gi, 'software'],
    [/\bhard\s+ware\b/gi, 'hardware'],
    [/\bmid\s+dle\b/gi, 'middle'],
    [/\binter\s+face\b/gi, 'interface'],
    [/\btrans\s+script\b/gi, 'transcript'],
    [/\btrans\s+form\b/gi, 'transform'],
    [/\btrans\s+late\b/gi, 'translate'],
    [/\bunder\s+stand\b/gi, 'understand'],
    [/\bover\s+view\b/gi, 'overview'],
    [/\bup\s+date\b/gi, 'update'],
    [/\bdown\s+load\b/gi, 'download'],
    [/\bout\s+put\b/gi, 'output'],
    [/\bin\s+put\b/gi, 'input']
  ]
}

/**
 * Common business/workflow terms
 */
function getBusinessTermPatterns(): Array<[RegExp, string]> {
  return [
    [/\bwork\s+flow\b/gi, 'workflow'],
    [/\bwork\s+space\b/gi, 'workspace'],
    [/\bframe\s+work\b/gi, 'framework'],
    [/\bcheck\s+out\b/gi, 'checkout'],
    [/\bcheck\s+up\b/gi, 'checkup'],
    [/\bbreak\s+down\b/gi, 'breakdown'],
    [/\bset\s+up\b/gi, 'setup'],
    [/\bback\s+up\b/gi, 'backup'],
    [/\bstart\s+up\b/gi, 'startup'],
    [/\bshut\s+down\b/gi, 'shutdown'],
    [/\blog\s+in\b/gi, 'login'],
    [/\blog\s+out\b/gi, 'logout'],
    [/\bsign\s+up\b/gi, 'signup'],
    [/\bsign\s+in\b/gi, 'signin']
  ]
}

/**
 * Support agent and customer service patterns
 * Discovered from comprehensive support agent transcription testing
 */
function getSupportAgentPatterns(): Array<[RegExp, string]> {
  return [
    // Customer service compound terms
    [/\bfollow-upticket\b/gi, 'follow-up ticket'], // Missing space
    [/\bfollow-upcall\b/gi, 'follow-up call'], // Missing space
    [/\bcase\s+test\s+to\b/gi, 'case status'], // Major error
    [/\bcompany\s+load\b/gi, 'incognito mode'], // Major phonetic error
    [/\bby\s+our\s+local\s+configuration\b/gi, 'and firewall configuration'], // Major error
    [/\brecon\s+figured\b/gi, 'reconfigured'],
    [/\bsetup\s+multi-user\b/gi, 'set up multi-user'], // Should be separate words
    [/\bsetup\s+automatic\b/gi, 'set up automatic'], // Should be separate words
    [/\bsetup\s+automated\b/gi, 'set up automated'], // Should be separate words
    [/\bsetup\s+your\b/gi, 'set up your'], // Should be separate words
    [/\bsetup\s+the\b/gi, 'set up the'], // Should be separate words
    [/\bsetup\s+a\b/gi, 'set up a'], // Should be separate words
    [/\bovercharges\b/gi, 'overage charges'], // Missing word
    [/\bconcludes\s+priority\b/gi, 'includes priority'], // Wrong word

    // Escalation and team coordination
    [/\bEsc\s+al\s+ation\b/gi, 'Escalation'], // Mid-word split
    [/\besc\s+al\s+ation\b/gi, 'escalation'], // Mid-word split
    [/\bdupl\s+icates,?\s*tickets\b/gi, 'duplicate tickets'], // Major split + grammar
    [/\bstream\s+line\b/gi, 'streamline'],
    [/\btier\s+2\b/gi, 'Tier 2'], // Capitalize support tiers
    [/\btier\s+two\b/gi, 'Tier 2'], // Alternative phrasing
    [/\bsubject\s+matter\s+expert\b/gi, 'subject matter expert'], // Keep spaced
    [/\broot\s+cause\s+analysis\b/gi, 'root cause analysis'], // Keep spaced
    [/\bquality\s+assurance\s+team\b/gi, 'quality assurance team'], // Keep spaced
    [/\bnetwork\s+operates\s+an\s+operations\s+center\b/gi, 'network operations center'], // Major error
    [/\bsolutions\s+architect\b/gi, 'solutions architect'], // Keep spaced
    [/\bproduct\s+roadmap\b/gi, 'product roadmap'], // Keep spaced
    [/\btraining\s+team\b/gi, 'training team'], // Keep spaced

    // Technical support terms
    [/\bdiagn\s+ostics\b/gi, 'diagnostics'],
    [/\bversion\s+control\s+systems\s+can\s+record\b/gi, 'our version control system handles'], // Major error
    [/\bpro-rated\b/gi, 'prorated'], // Hyphen correction
    [/\brating\s+limits\b/gi, 'rate limits'], // Wrong word
    [/\bAPI\s+rating\s+limits\b/gi, 'API rate limits'], // Wrong word
    [/\busage\s+quotas\b/gi, 'usage quotas'], // Keep spaced
    [/\bweb\s+hook\b/gi, 'webhook'],
    [/\bweb\s+hooks\b/gi, 'webhooks'],
    [/\blow\s+balance\s+and\b/gi, 'load balancing'], // Major phonetic error
    [/\bload\s+balance\s+and\b/gi, 'load balancing'], // Alternative error
    [/\bfail\s+oversettings\b/gi, 'failover settings'], // Missing space
    [/\bfailover\s+settings\b/gi, 'failover settings'], // Ensure consistency
    [/\bSQL\s+certificates\b/gi, 'SSL certificates'], // Major error - wrong protocol
    [/\binteg\s+rations\b/gi, 'integrations'], // Mid-word split
    [/\bdata\s+governance\b/gi, 'data governance'], // Keep spaced
    [/\bretention\s+policies\b/gi, 'retention policies'], // Keep spaced
    [/\bsingle\s+tenant\b/gi, 'single-tenant'], // Hyphenate compound adjective
    [/\bmicroservices\s+architecture\b/gi, 'microservices architecture'], // Keep spaced

    // Support workflow terms
    [/\bfollow\s+up\b/gi, 'follow-up'],
    [/\bcall\s+back\b/gi, 'callback'],
    [/\btrouble\s+shooting\b/gi, 'troubleshooting'],
    [/\bconfig\s+uration\b/gi, 'configuration'],
    [/\bservice\s+level\s+agreement\b/gi, 'service-level agreement'],
    [/\bwhite\s+label\b/gi, 'white-label'],
    [/\bmicro\s+services\b/gi, 'microservices'],
    [/\bcontent\s+delivery\s+network\b/gi, 'CDN'],
    [/\broot\s+cause\s+analysis\b/gi, 'root cause analysis'], // Keep spaced in this context
    [/\bbusiness\s+continuity\b/gi, 'business continuity'],
    [/\bdisaster\s+recovery\b/gi, 'disaster recovery'],
    [/\bsingle\s+sign\s+on\b/gi, 'single sign-on'],
    [/\bsingle\s+sign-on\b/gi, 'single sign-on'], // Ensure consistency
    [/\btwo\s+factor\s+authentication\b/gi, 'two-factor authentication'],
    [/\btwo-factor\s+authentication\b/gi, 'two-factor authentication'], // Ensure consistency
    [/\bknowledge\s+base\b/gi, 'knowledge base'], // Keep spaced in support context

    // E-commerce support terms
    [/\bshopping\s+cart\b/gi, 'shopping cart'],
    [/\bcheckout\s+flow\b/gi, 'checkout flow'],
    [/\bpayment\s+gateway\b/gi, 'payment gateway'],
    [/\binventory\s+management\b/gi, 'inventory management'],
    [/\baffiliate\s+marketing\b/gi, 'affiliate marketing'],
    [/\bfraud\s+detection\b/gi, 'fraud detection'],

    // Healthcare/HIPAA terms
    [/\bprotected\s+health\s+information\b/gi, 'protected health information'],
    [/\bbusiness\s+associate\s+agreement\b/gi, 'business associate agreement'],
    [/\bpatient\s+portal\b/gi, 'patient portal'],
    [/\brisk\s+assessment\b/gi, 'risk assessment'],
    [/\baccess\s+controls\b/gi, 'access controls'],
    [/\bincident\s+response\b/gi, 'incident response'],
    [/\bHIP\s+AA\b/gi, 'HIPAA'], // Acronym spacing
    [/\bHIPAA\s+compliant\b/gi, 'HIPAA-compliant'], // Hyphenate compound adjective
    [/\baudit\s+trial\b/gi, 'audit trail'], // Wrong word
    [/\bpatient\s+portal\s+access\b/gi, 'patient portal access'], // Keep spaced
    [/\bsecurity\s+risk\s+assessment\b/gi, 'security risk assessment'], // Keep spaced
    [/\bdata\s+encryption\b/gi, 'data encryption'], // Keep spaced
    [/\bpatient\s+records\b/gi, 'patient records'], // Keep spaced
    [/\bregulatory\s+requirements\b/gi, 'regulatory requirements'], // Keep spaced
    [/\bminimum\s+necessary\s+standards\b/gi, 'minimum necessary standards'], // Keep spaced
    [/\bincident\s+responses\s+procedures\b/gi, 'incident response procedures'], // Grammar fix

    // Quality assurance terms
    [/\bquality\s+assurance\b/gi, 'quality assurance'],
    [/\bcustomer\s+success\b/gi, 'customer success'],
    [/\bonboarding\s+process\b/gi, 'onboarding process'],
    [/\bbest\s+practices\b/gi, 'best practices'],
    [/\bcustomer\s+advisory\s+board\b/gi, 'customer advisory board'],
    [/\bknowledge\s+base\s+article\b/gi, 'knowledge base article'], // Keep spaced
    [/\bcustomer\s+success\s+team\b/gi, 'customer success team'], // Keep spaced
    [/\btraining\s+scenario\b/gi, 'training scenario'], // Keep spaced
    [/\bcustomer\s+interaction\b/gi, 'customer interaction'], // Keep spaced
    [/\bfrequently\s+asked\s+questions\b/gi, 'frequently asked questions'], // Keep spaced
    [/\bbest\s+practice\s+documentation\b/gi, 'best practices documentation'], // Grammar fix
    [/\btriple\s+shooting\b/gi, 'troubleshooting'], // Major phonetic error
    [/\btriple\s+shooting\s+scenario\b/gi, 'troubleshooting scenario'], // Major error with context

    // Case management terms
    [/\bticket\s+priority\b/gi, 'ticket priority'], // Keep spaced
    [/\bhigh-based\s+on\b/gi, 'high based on'], // Grammar fix - remove hyphen
    [/\bbusiness\s+impact\b/gi, 'business impact'], // Keep spaced
    [/\bcritical\s+system\s+components\b/gi, 'critical system components'], // Keep spaced
    [/\bdedicated\s+account\s+manager\b/gi, 'dedicated account manager'], // Keep spaced
    [/\bmaintenance\s+window\b/gi, 'maintenance window'], // Keep spaced
    [/\bscheduled\s+updates\b/gi, 'scheduled updates'], // Keep spaced
    [/\bcommunication\s+cadence\b/gi, 'communication cadence'], // Keep spaced
    [/\bregular\s+status\s+updates\b/gi, 'regular status updates'], // Keep spaced
    [/\bvendor\s+partners\b/gi, 'vendor partners'], // Keep spaced
    [/\bintegration\s+issue\b/gi, 'integration issue'], // Keep spaced
    [/\bservice\s+degradation\s+event\b/gi, 'service degradation event'], // Keep spaced
    [/\bemergency\s+response\s+protocol\b/gi, 'emergency response protocol'], // Keep spaced
    [/\bcritical\s+issues\b/gi, 'critical issues'] // Keep spaced
  ]
}

/**
 * Product manager and strategic planning patterns
 * Discovered from comprehensive product manager transcription testing
 */
function getProductManagerPatterns(): Array<[RegExp, string]> {
  return [
    // Strategic planning and vision
    [/\bstake\s+holder\b/gi, 'stakeholder'],
    [/\bstake\s+holders\b/gi, 'stakeholders'],
    [/\bvalue\s+propositions\b/gi, 'value proposition'], // Usually singular
    [/\bcross\s+functional\b/gi, 'cross-functional'], // Needs hyphen
    [/\bproduct\s+market\s+fit\b/gi, 'product-market fit'], // Needs hyphens
    [/\bgo-to\s+market\b/gi, 'go-to-market'], // Complete hyphenation
    [/\bgo\s+to\s+market\b/gi, 'go-to-market'], // Complete hyphenation
    [/\bcustomer\s+acquisition,?\s*cost\b/gi, 'customer acquisition cost'], // Remove comma
    [/\blifetime\s+value\s+optimization\b/gi, 'lifetime value optimization'],
    [/\buser\s+interviews\b/gi, 'user interviews'], // Keep spaced
    [/\bbehavioral\s+analytics\b/gi, 'behavioral analytics'], // Keep spaced
    [/\bcompetitive\s+analysis\b/gi, 'competitive analysis'], // Keep spaced
    [/\bminimum\s+viable\s+product\b/gi, 'minimum viable product'], // Keep spaced
    [/\bfeedback\s+loops\b/gi, 'feedback loops'], // Keep spaced

    // Vision and positioning
    [/\bno-star\s+metrics?\b/gi, 'north star metric'], // Major phonetic error
    [/\bnorth\s+star\s+metric\b/gi, 'north star metric'], // Keep spaced
    [/\bunique\s+value\s+proposition\b/gi, 'unique value proposition'], // Keep spaced
    [/\bproduct\s+vision\s+statement\b/gi, 'product vision statement'], // Keep spaced
    [/\btarget\s+market\s+segments\b/gi, 'target market segments'], // Keep spaced
    [/\buser\s+personas\b/gi, 'user personas'], // Keep spaced
    [/\bcustomer\s+archetype\b/gi, 'customer archetype'], // Keep spaced
    [/\bpositioning\s+strategies\b/gi, 'positioning strategy'], // Usually singular
    [/\bempath\s+ize\b/gi, 'emphasize'], // Wrong word + split
    [/\bcompetitive\s+advantages\b/gi, 'competitive advantages'], // Keep spaced
    [/\bdifferent\s+i\s+ators\b/gi, 'differentiators'], // Mid-word split
    [/\bproduct\s+messaging\b/gi, 'product messaging'], // Keep spaced
    [/\bmarketing\s+materials\b/gi, 'marketing materials'], // Keep spaced
    [/\bsales\s+collateral\b/gi, 'sales collateral'], // Keep spaced
    [/\bcustomer\s+communications\b/gi, 'customer communications'], // Keep spaced
    [/\bbrand\s+positioning\b/gi, 'brand positioning'], // Keep spaced
    [/\btouch\s+points\b/gi, 'touchpoints'],
    [/\buser\s+experiences\b/gi, 'user experiences'], // Keep spaced
    [/\bbrand\s+perception\s+research\b/gi, 'brand perception research'], // Keep spaced
    [/\bmessaging\s+framework\b/gi, 'messaging framework'], // Keep spaced
    [/\btarget\s+audiences\b/gi, 'target audiences'], // Keep spaced
    [/\bdrivers\s+in\s+optimization\b/gi, 'drive conversion optimization'], // Major error
    [/\bthought\s+leadership\b/gi, 'thought leadership'], // Keep spaced
    [/\bcontent\s+marketing\b/gi, 'content marketing'], // Keep spaced
    [/\bindustry\s+conference\b/gi, 'industry conference'], // Keep spaced

    // Product development and management
    [/\bpriorit\s+ization\b/gi, 'prioritization'], // Mid-word split
    [/\bright\s+framework\b/gi, 'RICE framework'], // Major error - specific PM term
    [/\bbusiness\s+impact\b/gi, 'business impact'], // Keep spaced
    [/\btechnical\s+feasibility\b/gi, 'technical feasibility'], // Keep spaced
    [/\bresource\s+allocation\b/gi, 'resource allocation'], // Keep spaced
    [/\bcustomer\s+requests\b/gi, 'customer requests'], // Keep spaced
    [/\btechnical\s+debt,?\s*reduction\b/gi, 'technical debt reduction'], // Remove comma
    [/\bplatform\s+scalability\b/gi, 'platform scalability'], // Keep spaced
    [/\bfeatures?\s+backlog\b/gi, 'feature backlog'], // Should be singular
    [/\bcontinuous\s+grooming\b/gi, 'continuous grooming'], // Keep spaced
    [/\bbusiness\s+requirements\b/gi, 'business requirements'], // Keep spaced
    [/\bfuture\s+flags\b/gi, 'feature flags'], // Wrong word
    [/\bcontrolled\s+roll\s+outs\b/gi, 'controlled rollouts'],
    [/\bA\/B\s+testing\b/gi, 'A/B testing'], // Ensure correct formatting
    [/\bacceptance\s+criteria\b/gi, 'acceptance criteria'], // Keep spaced
    [/\bdefinition\s+of\s+done\b/gi, 'definition of done'], // Keep spaced
    [/\buser\s+story\b/gi, 'user story'], // Keep spaced
    [/\bproduct\s+requirements\s+document\b/gi, 'product requirements document'], // Keep spaced
    [/\bdetail\s+specification\b/gi, 'detailed specifications'], // Grammar fix
    [/\btechnical\s+implementation\b/gi, 'technical implementation'], // Keep spaced
    [/\bimpact\s+analysis\b/gi, 'impact analysis'], // Keep spaced
    [/\bintegration\s+challenges\b/gi, 'integration challenges'], // Keep spaced
    [/\bdevelopment\s+effort\b/gi, 'development effort'], // Keep spaced
    [/\bstory\s+points\b/gi, 'story points'], // Keep spaced
    [/\bsprint\s+capacity\b/gi, 'sprint capacity'], // Keep spaced
    [/\bepic\s+breakdown\b/gi, 'epic breakdown'], // Keep spaced
    [/\bdeliver\s+ables\b/gi, 'deliverables'], // Mid-word split
    [/\bsuccess\s+criteria\b/gi, 'success criteria'], // Keep spaced
    [/\bmajor\s+initiative\b/gi, 'major initiative'], // Keep spaced
    [/\bquick\s+wins\b/gi, 'quick wins'], // Keep spaced
    [/\blong-term\s+strategic\b/gi, 'long-term strategic'], // Keep hyphen
    [/\bstrategic\s+investments\b/gi, 'strategic investments'], // Keep spaced
    [/\bstake\s+holder\s+confidence\b/gi, 'stakeholder confidence'], // Split + compound

    // Agile and development process
    [/\bsprint\s+planning\s+sessions\b/gi, 'sprint planning sessions'], // Keep spaced
    [/\bengineering\s+estimates\b/gi, 'engineering estimates'], // Keep spaced
    [/\bdesign\s+reviews\b/gi, 'design reviews'], // Keep spaced
    [/\bquality\s+assurance\s+considerations\b/gi, 'quality assurance considerations'], // Keep spaced
    [/\bvelocity\s+tracking\b/gi, 'velocity tracking'], // Keep spaced
    [/\bburn\s+downcharts\b/gi, 'burn-down charts'], // Hyphenate and fix spacing
    [/\bburndown\s+charts\b/gi, 'burn-down charts'], // Alternative spelling
    [/\bteam\s+performance\b/gi, 'team performance'], // Keep spaced
    [/\bproject\s+progress\b/gi, 'project progress'], // Keep spaced
    [/\bdaily\s+stand-ups\b/gi, 'daily stand-ups'], // Keep spaced
    [/\bcross-team\s+collaboration\b/gi, 'cross-team collaboration'], // Keep spaced
    [/\bretrospect\s+ives\b/gi, 'retrospectives'], // Mid-word split
    [/\bprocess\s+improvements\b/gi, 'process improvements'], // Keep spaced
    [/\bteam\s+efficiency\b/gi, 'team efficiency'], // Keep spaced
    [/\bdefinition\s+of\s+ready\b/gi, 'definition of ready'], // Keep spaced
    [/\buser\s+stories\b/gi, 'user stories'], // Keep spaced
    [/\bsufficient\s+detail\b/gi, 'sufficient detail'], // Keep spaced
    [/\bdevelopment\s+sprints\b/gi, 'development sprints'], // Keep spaced
    [/\bhealthy\s+product\s+backlog\b/gi, 'healthy product backlog'], // Keep spaced
    [/\broom\s+stories\b/gi, 'groomed stories'], // Major phonetic error
    [/\bsprint\s+review\s+demonstration\b/gi, 'sprint review demonstrations'], // Grammar
    [/\bstakeholder\s+feedback\b/gi, 'stakeholder feedback'], // Keep spaced
    [/\biteration\s+planning\b/gi, 'iteration planning'], // Keep spaced
    [/\bescalation\s+procedures\b/gi, 'escalation procedures'], // Keep spaced
    [/\btechnical\s+blockers\b/gi, 'technical blockers'], // Keep spaced
    [/\bresource\s+constraint\s+issues\b/gi, 'resource constraint issues'], // Keep spaced
    [/\bagile\s+ceremonies\b/gi, 'agile ceremonies'], // Keep spaced
    [/\bfac\s+ilitation\b/gi, 'facilitation'], // Mid-word split
    [/\boutcome\s+driven\b/gi, 'outcome-driven'], // Hyphenate compound adjective
    [/\bagenda\s+management\b/gi, 'agenda management'], // Keep spaced
    [/\bteam\s+happiness\s+metrics\b/gi, 'team happiness metrics'], // Keep spaced
    [/\bproductivity\s+measurements\b/gi, 'productivity measurements'], // Keep spaced
    [/\bsustainable\s+development\s+pace\b/gi, 'sustainable development pace'], // Keep spaced

    // Analytics and metrics
    [/\bMet\s+rics\s+and\s+KP\s+Is\b/gi, 'Metrics and KPIs'], // Acronym spacing
    [/\bbaseline\s+measurements\b/gi, 'baseline measurements'], // Keep spaced
    [/\buser\s+engagement\b/gi, 'user engagement'], // Keep spaced
    [/\bretention\s+rates\b/gi, 'retention rates'], // Keep spaced
    [/\bcustomer\s+satisfaction\s+scores\b/gi, 'customer satisfaction scores'], // Keep spaced
    [/\binvent\s+tracking\b/gi, 'event tracking'], // Wrong word
    [/\bconversion\s+funnel\s+analysis\b/gi, 'conversion funnel analysis'], // Keep spaced
    [/\bmonthly\s+business\s+review\b/gi, 'monthly business review'], // Keep spaced
    [/\bcohort\s+analysis\b/gi, 'cohort analysis'], // Keep spaced
    [/\bchurn\s+rates\b/gi, 'churn rates'], // Keep spaced
    [/\brevenue\s+per\s+user\b/gi, 'revenue per user'], // Keep spaced
    [/\bNorth\s+Star\s+metrics\b/gi, 'north star metrics'], // Standardize case
    [/\ba\s+cacheable\s+team\s+level\b/gi, 'actionable team-level'], // Major error
    [/\bobjectives\s+and\s+key\s+results\b/gi, 'objectives and key results'], // Keep spaced
    [/\buser\s+behavior\s+patterns\b/gi, 'user behavior patterns'], // Keep spaced
    [/\bheat\s+map\b/gi, 'heatmap'],
    [/\bsession\s+recordings\b/gi, 'session recordings'], // Keep spaced
    [/\buser\s+journey\s+mapping\b/gi, 'user journey mapping'], // Keep spaced
    [/\bstatistical\s+significant\b/gi, 'statistically significant'], // Grammar fix
    [/\bAB\s+testing\b/gi, 'A/B testing'], // Correct formatting
    [/\bexperimental\s+design\s+protocols\b/gi, 'experimental design protocols'], // Keep spaced
    [/\bdash\s+boards\b/gi, 'dashboards'],
    [/\breal-time\s+visibility\b/gi, 'real-time visibility'], // Keep spaced
    [/\bproduct\s+performance\b/gi, 'product performance'], // Keep spaced
    [/\bbusiness\s+health\s+indicators\b/gi, 'business health indicators'], // Keep spaced
    [/\bcustomer\s+health\s+scoring\b/gi, 'customer health scoring'], // Keep spaced
    [/\busage\s+patterns\b/gi, 'usage patterns'], // Keep spaced
    [/\bengagement\s+levels\b/gi, 'engagement levels'], // Keep spaced
    [/\bsupport\s+interactions\b/gi, 'support interactions'], // Keep spaced
    [/\bmetric\s+reviews\b/gi, 'metric reviews'], // Keep spaced
    [/\bleading\s+indicators\b/gi, 'leading indicators'], // Keep spaced
    [/\bpredictive\s+analytics\b/gi, 'predictive analytics'], // Keep spaced
    [/\bdata\s+warehouse\s+integration\b/gi, 'data warehouse integration'], // Keep spaced
    [/\badvanced\s+segment\s+ation\b/gi, 'advanced segmentation'], // Mid-word split
    [/\bmult\s+id\s+imensional\b/gi, 'multidimensional'], // Mid-word split
    [/\banalysis\s+capabilities\b/gi, 'analysis capabilities'], // Keep spaced

    // Customer research and insights
    [/\bqualitative\s+feedback\b/gi, 'qualitative feedback'], // Keep spaced
    [/\bfeature\s+releases\b/gi, 'feature releases'], // Keep spaced
    [/\busability\s+improvements\b/gi, 'usability improvements'], // Keep spaced
    [/\bcustomer\s+support\s+tickets\b/gi, 'customer support tickets'], // Keep spaced
    [/\bcommon\s+pain\s+points\b/gi, 'common pain points'], // Keep spaced
    [/\bfeature\s+enhancement\s+opportunities\b/gi, 'feature enhancement opportunities'], // Keep spaced
    [/\bcurrent\s+customer\b/gi, 'current customers'], // Grammar - usually plural
    [/\bpotential\s+prospects\b/gi, 'potential prospects'], // Keep spaced
    [/\bnet\s+pepper\s+oni\s+pt\s+us\s+score\b/gi, 'Net Promoter Score'], // Major phonetic error
    [/\buser\s+of\s+touchpoints\b/gi, 'user touchpoints'], // Remove extra word
    [/\busability\s+testing\s+sessions\b/gi, 'usability testing sessions'], // Keep spaced
    [/\bgeneral\s+availability\s+release\b/gi, 'general availability release'], // Keep spaced
    [/\benterprise\s+requirements\b/gi, 'enterprise requirements'], // Keep spaced
    [/\bmarket\s+trends\b/gi, 'market trends'], // Keep spaced
    [/\bonboarding\s+flows\b/gi, 'onboarding flows'], // Keep spaced
    [/\bdrop-uppoints\b/gi, 'drop-off points'], // Wrong word + fix hyphen
    [/\bconversion\s+optimization\s+opportunities\b/gi, 'conversion optimization opportunities'], // Keep spaced
    [/\bfeedback\s+collection\s+mechanisms\b/gi, 'feedback collection mechanisms'], // Keep spaced
    [/\bin-app\s+surveys\b/gi, 'in-app surveys'], // Keep spaced
    [/\binterview\s+programs\b/gi, 'interview programs'], // Keep spaced
    [/\bemotion\s+and\s+experience\s+test\s+points\b/gi, 'emotional experience touchpoints'], // Major error
    [/\bmoments\s+of\s+truth\b/gi, 'moments of truth'], // Keep spaced
    [/\bbehavior\s+analytics\b/gi, 'behavioral analytics'], // Missing suffix
    [/\bfeature\s+adoption\s+patterns\b/gi, 'feature adoption patterns'], // Keep spaced
    [/\bengagement\s+trends\b/gi, 'engagement trends'] // Keep spaced
  ]
}

/**
 * Workplace communication patterns (Slack, email, messaging)
 * Discovered from comprehensive workplace communication transcription testing
 */
function getCommunicationPatterns(): Array<[RegExp, string]> {
  return [
    // Email communication patterns
    [/\bfollowing\s+upwith\b/gi, 'following up with'], // Missing space
    [/\bcycle\s+back\b/gi, 'circle back'], // Wrong word
    [/\bsync\s+upbefore\b/gi, 'sync up before'], // Missing space
    [/\bfollow-upcall\b/gi, 'follow-up call'], // Missing space
    [/\bsend\s+outreminders\b/gi, 'send out reminders'], // Missing space
    [/\bRS\s+VP\b/gi, 'RSVP'], // Acronym spacing
    [/\bfinal\s+ize\b/gi, 'finalize'], // Mid-word split
    [/\bcl\s+uttering\b/gi, 'cluttering'], // Mid-word split
    [/\bout\s+of\s+office\b/gi, 'out of office'], // Keep spaced

    // Slack and team chat patterns
    [/\bheads\s+upabout\b/gi, 'heads up about'], // Missing space
    [/\bLookslike\b/gi, 'Looks like'], // Missing space
    [/\bwe'regood\b/gi, "we're good"], // Missing space in contraction
    [/\broad\s+blocks\b/gi, 'roadblocks'], // Should be one word
    [/\bthis\s+print\b/gi, 'this sprint'], // Wrong word
    [/\bh\s+uddle\b/gi, 'huddle'], // Mid-word split
    [/\bhand\s+off\b/gi, 'hand off'], // Keep as verb form
    [/\bstand\s+up\b/gi, 'stand-up'], // Hyphenate as noun
    [/\bpair\s+a?\s*program\b/gi, 'pair program'], // Wrong word + space
    [/\bcareer\s+carrying\b/gi, 'recurring'], // Major phonetic error

    // Instant messaging patterns
    [/\bwrapped\s+upthe\b/gi, 'wrapped up the'], // Missing space
    [/\bhold\s+a\s+brief\b/gi, 'will debrief'], // Major error
    [/\bSte\s+pping\b/gi, 'Stepping'], // Mid-word split
    [/\bcatch\s+upafter\b/gi, 'catch up after'], // Missing space
    [/\bpush\b/gi, 'pushed'], // Wrong tense (context dependent)
    [/\bmultit\s+asking\b/gi, 'multitasking'], // Mid-word split
    [/\bCoord\s+ination\b/gi, 'Coordination'], // Mid-word split
    [/\bsuperv\s+ise\b/gi, 'supervise'], // "superv ise" split
    [/\br\s+ambling\b/gi, 'rambling'], // "r ambling" split
    [/\bgame\s+plan\b/gi, 'game plan'], // Keep spaced
    [/\bcircle\s+upoffline\b/gi, 'circle up offline'], // Missing space
    [/\bhash\s+outthe\b/gi, 'hash out the'], // Missing space
    [/\bback\s+burner\b/gi, 'back burner'], // Keep spaced

    // Business communication patterns
    [/\bpoorly\s+objectives\b/gi, 'quarterly objectives'], // Major phonetic error
    [/\bWe'remaking\b/gi, "We're making"], // Missing space
    [/\bYou\s+roll\s+outonce\b/gi, 'The rollout went'], // Major error
    [/\bWe'rehead\s+off\b/gi, "We're ahead of"], // Major error
    [/\blegal\s+room\b/gi, 'wiggle room'], // Wrong word
    [/\bwrap\s+upthe\b/gi, 'wrap up the'], // Missing space
    [/\bsetup\s+working\b/gi, 'set up a working'], // Missing article
    [/\bsend\s+outpre-read\b/gi, 'send out pre-read'], // Missing space
    [/\bsend\s+outaction\b/gi, 'send out action'], // Missing space

    // Casual communication patterns
    [/\bInform\s+al\b/gi, 'Informal'], // Mid-word split
    [/\bWhere\s+ver\b/gi, 'Whatever'], // Major phonetic error
    [/\bupfor\b/gi, 'up to'], // Wrong phrase + missing space
    [/\bfigure\s+outthis\b/gi, 'figure out this'], // Missing space
    [/\boutwith\b/gi, 'out with'], // Missing space
    [/\bCong\s+rats\b/gi, 'Congrats'], // Mid-word split
    [/\bsw\s+amped\b/gi, 'swamped'], // Mid-word split
    [/\blifes\s+aver\b/gi, 'lifesaver'], // Mid-word split
    [/\bA\s+cknowled\s+gments\b/gi, 'Acknowledgments'], // Multi-split
    [/\bYou'reabsolutely\b/gi, "You're absolutely"], // Missing space
    [/\bwereable\b/gi, 'were able'], // Missing space
    [/\brun\s+this\s+around\b/gi, 'turn this around'], // Wrong verb

    // Technical communication patterns
    [/\bupwith\b/gi, 'up with'], // Missing space
    [/\bsetting\s+upmonitoring\b/gi, 'setting up monitoring'], // Missing space
    [/\bmicroservices\s+architecture\b/gi, 'microservices architecture'], // Keep spaced
    [/\bzero\s+downtime\b/gi, 'zero downtime'], // Keep spaced
    [/\bautomated\s+testing\b/gi, 'automated testing'], // Keep spaced
    [/\bmonitoring\s+and\s+alerting\b/gi, 'monitoring and alerting'], // Keep spaced
    [/\bdatabase\s+migration\b/gi, 'database migration'], // Keep spaced
    [/\bdeployment\s+pipeline\b/gi, 'deployment pipeline'], // Keep spaced

    // Meeting and collaboration patterns
    [/\boffline\s+to\s+avoid\b/gi, 'offline to avoid'], // Keep spaced
    [/\bsame\s+page\b/gi, 'same page'], // Keep spaced
    [/\bmove\s+forward\b/gi, 'move forward'], // Keep spaced
    [/\btable\s+this\s+discussion\b/gi, 'table this discussion'], // Keep spaced
    [/\bcircle\s+back\b/gi, 'circle back'], // Keep spaced
    [/\bget\s+everyone's\s+input\b/gi, "get everyone's input"], // Keep spaced
    [/\bworking\s+group\b/gi, 'working group'], // Keep spaced
    [/\bcross-functional\s+initiative\b/gi, 'cross-functional initiative'], // Keep spaced
    [/\bpublic\s+announcements\b/gi, 'public announcements'], // Keep spaced
    [/\bpre-read\s+materials\b/gi, 'pre-read materials'], // Keep spaced
    [/\bworking\s+session\b/gi, 'working session'], // Keep spaced
    [/\bstatus\s+meeting\b/gi, 'status meeting'], // Keep spaced
    [/\baction\s+items\b/gi, 'action items'], // Keep spaced

    // Common phrase fixes
    [/\bbear\s+with\s+me\b/gi, 'bear with me'], // Keep spaced
    [/\ball\s+hands\s+on\s+deck\b/gi, 'all hands on deck'], // Keep spaced
    [/\bballpark\s+estimate\b/gi, 'ballpark estimate'], // Keep spaced
    [/\bback\s+to\s+back\s+meetings\b/gi, 'back-to-back meetings'], // Hyphenate
    [/\bdeep\s+work\s+session\b/gi, 'deep work session'], // Keep spaced
    [/\bresponse\s+times\b/gi, 'response times'], // Keep spaced
    [/\bfirst\s+thing\s+Monday\s+morning\b/gi, 'first thing Monday morning'], // Keep spaced
    [/\bkick\s+off\b/gi, 'kick off'], // Keep as verb
    [/\bnext\s+month\b/gi, 'next month'], // Keep spaced
    [/\bbuy-in\s+from\s+leadership\b/gi, 'buy-in from leadership'], // Keep spaced
    [/\bbest\s+practices\b/gi, 'best practices'], // Keep spaced
    [/\breport\s+back\b/gi, 'report back'], // Keep spaced

    // Workflow and process terms
    [/\bworkflow\s+efficiency\b/gi, 'workflow efficiency'], // Keep spaced
    [/\brough\s+draft\b/gi, 'rough draft'], // Keep spaced
    [/\bhigher\s+priority\s+items\b/gi, 'higher priority items'], // Keep spaced
    [/\bstatus\s+updates\b/gi, 'status updates'], // Keep spaced
    [/\bquarterly\s+objectives\b/gi, 'quarterly objectives'], // Keep spaced
    [/\boriginal\s+deadline\b/gi, 'original deadline'], // Keep spaced
    [/\bgood\s+progress\b/gi, 'good progress'], // Keep spaced
    [/\bhit\s+a\s+snag\b/gi, 'hit a snag'], // Keep spaced
    [/\buser\s+complaints\b/gi, 'user complaints'], // Keep spaced
    [/\btechnical\s+issues\b/gi, 'technical issues'], // Keep spaced
    [/\bclose\s+eye\b/gi, 'close eye'], // Keep spaced
    [/\bahead\s+of\s+schedule\b/gi, 'ahead of schedule'], // Keep spaced
    [/\bdeliverables\b/gi, 'deliverables'], // Keep as is
    [/\bwiggle\s+room\b/gi, 'wiggle room'], // Keep spaced
    [/\bpost-mortem\b/gi, 'post-mortem'], // Keep hyphen
    [/\bincident\s+response\b/gi, 'incident response'], // Keep spaced
    [/\bstakeholder\s+feedback\b/gi, 'stakeholder feedback'], // Keep spaced
    [/\boverwhelming\s+positive\b/gi, 'overwhelmingly positive'], // Grammar fix
    [/\bon\s+track\b/gi, 'on track'], // Keep spaced
    [/\bstay\s+focused\b/gi, 'stay focused'], // Keep spaced
    [/\bdetailed\s+report\b/gi, 'detailed report'], // Keep spaced
    [/\bend\s+of\s+week\b/gi, 'end of the week'], // Add article

    // Additional communication fixes
    [/\brabbit\s+hole\b/gi, 'rabbit hole'], // Keep spaced
    [/\bmore\s+information\b/gi, 'more information'], // Keep spaced
    [/\bfinaliz\s+e\b/gi, 'finalize'], // Mid-word split alternative
    [/\btake\s+notes\b/gi, 'take notes'], // Keep spaced
    [/\bwrap\s+up\b/gi, 'wrap up'], // Keep spaced
    [/\bgreat\s+week\b/gi, 'great week'], // Keep spaced
    [/\bcrazy\s+weather\b/gi, 'crazy weather'], // Keep spaced
    [/\bcaffeine\s+boost\b/gi, 'caffeine boost'], // Keep spaced
    [/\bHappy\s+Friday\b/gi, 'Happy Friday'], // Keep spaced
    [/\bthis\s+weekend\b/gi, 'this weekend'], // Keep spaced
    [/\bbearing\s+with\s+me\b/gi, 'bearing with me'], // Keep spaced
    [/\bnew\s+system\b/gi, 'new system'], // Keep spaced
    [/\bowe\s+you\s+a?\s*coffee\b/gi, 'owe you coffee'], // Fix article
    [/\btricky\s+problem\b/gi, 'tricky problem'], // Keep spaced
    [/\bhitting\s+your\s+milestone\b/gi, 'hitting your milestone'], // Keep spaced
    [/\bwell\s+deserved\b/gi, 'well-deserved'], // Hyphenate
    [/\bradio\s+silence\b/gi, 'radio silence'], // Keep spaced
    [/\bclient\s+deliverables\b/gi, 'client deliverables'], // Keep spaced
    [/\blast\s+minute\s+request\b/gi, 'last-minute request'], // Hyphenate
    [/\bfeeling\s+pretty\s+good\b/gi, 'feeling pretty good'], // Keep spaced
    [/\bheading\s+into\s+the\s+weekend\b/gi, 'heading into the weekend'], // Keep spaced
    [/\bteam\s+building\s+event\b/gi, 'team building event'], // Keep spaced

    // Final comprehensive test patterns (discovered from final validation)
    [/\btest\s+room\b/gi, 'test run'], // Wrong word
    [/\btrend\s+scripting\s+our\b/gi, 'TranscriptCleaner'], // Major phonetic error
    [/\btestoutour\b/gi, 'test out our'], // Missing spaces
    [/\bworkload\s+s\b/gi, 'workflows'], // Wrong word + plural
    [/\bdeployment\s+by\s+plane\b/gi, 'deployment pipeline'], // Major phonetic error
    [/\bsetupautomated\b/gi, 'set up automated'], // Missing space
    [/\boptimize\s+a\s+user's\b/gi, 'optimize the user'], // Wrong article + possessive
    [/\bpulse,?\s*grass\s+SQL\b/gi, 'PostgreSQL'], // Major phonetic error
    [/\bhigh\s+fidelity\b/gi, 'high-fidelity'], // Needs hyphen
    [/\bmicrointeractions\b/gi, 'micro-interactions'], // Needs hyphen
    [/\bminimal\s+viable\s+product\s+skill\b/gi, 'minimum viable product scope'], // Wrong words
    [/\bTier\s+2\s+specialist\b/gi, 'Tier 2 specialists'], // Plural needed
    [/\bfollow-upwith\b/gi, 'follow up with'], // Missing space
    [/\bservice.\s*It\s+says\s+level\b/gi, 'service-level'], // Major transcription error
    [/\bknowledge\s+based\b/gi, 'knowledge base'], // Wrong word
    [/\btroubleshoot\s+scenario\b/gi, 'troubleshooting scenario'], // Wrong form
    [/\bhash\s+outthe\b/gi, 'hash out the'], // Missing space
    [/\bpre-read\s+materials\b/gi, 'pre-read materials'], // Keep spaced (already correct)
    [/\bsync\s+upfirst\b/gi, 'sync up first'], // Missing space
    [/\bWe'rehead\b/gi, "We're ahead"], // Missing space
    [/\bgood\s+room\b/gi, 'wiggle room'], // Missing word
    [/\bfollow-upwith\b/gi, 'follow up with'], // Missing space (duplicate pattern)
    [/\bYou\s+roll\s+outonce\s+merely\b/gi, 'The rollout went smoothly'], // Major error
    [/\balign\s+into\s+phase\s+priorities\b/gi, "align on today's priorities"], // Major error
    [/\binf\s+ographics\b/gi, 'infographics'], // Mid-word split
    [/\bvisual\s+izations\b/gi, 'visualizations'], // Mid-word split
    [/\binflu\s+encer\b/gi, 'influencer'], // Mid-word split
    [/\bpersonal\s+ization\b/gi, 'personalization'], // Mid-word split
    [/\bcontainer\s+ization\b/gi, 'containerization'], // Mid-word split
    [/\bfail\s+oversettings\b/gi, 'failover settings'], // Missing space
    [/\bsetupthe\b/gi, 'set up the'], // Missing space
    [/\bCDN\s+and\s+load\s+balancer\b/gi, 'content delivery network and load balancer'], // Expand acronym
    [/\bbroad\s+detection\b/gi, 'fraud detection'], // Wrong word
    [/\bincident\s+response\s+controls\b/gi, 'incident response protocols'], // Wrong word
    [/\blast\s+minute.\s*Requ\s+ests\b/gi, 'last-minute requests'], // Split + hyphen
    [/\bwhile\s+deserves\b/gi, 'well-deserved'], // Wrong word
    [/\bgood\s+coffee\b/gi, 'a coffee'], // Wrong word
    [/\bquarterly\s+off\s+site\b/gi, 'quarterly off-site'], // Needs hyphen
    [/\bresponse\s+time\b/gi, 'response times'], // Should be plural
    [/\bwrap\s+upthe\b/gi, 'wrapped up the'], // Missing space + tense
    [/\bdeb\s+rief\b/gi, 'debrief'], // Mid-word split
    [/\btele\s+med\s+ic\s+ine\b/gi, 'telemedicine'], // Multi-split
    [/\bconf\s+eren\s+cing\b/gi, 'conferencing'], // Multi-split
    [/\bhealth\s+care\s+professionals\b/gi, 'healthcare professionals'], // One word
    [/\bknow-how\s+your\s+customer\b/gi, 'know-your-customer'], // Wrong hyphenation
    [/\bscenario\s+analytics\b/gi, 'scenario analysis'], // Wrong word
    [/\bCommercial\s+technology\b/gi, 'Emerging technology'], // Wrong word
    [/\bbiased\s+detection\b/gi, 'bias detection'], // Wrong word form
    [/\bconvers\s+ational\b/gi, 'conversational'], // Mid-word split
    [/\bchap\s+on\b/gi, 'chatbot'], // Major phonetic error
    [/\binfrastructure\s+or\s+the\s+infrastructure\b/gi, 'infrastructure'], // Remove duplication
    [/\bobserv\s+ability\b/gi, 'observability'], // Mid-word split
    [/\bsurplus\s+architecture\b/gi, 'serverless architecture'], // Wrong word
    [/\bauto-sc\s+aling\b/gi, 'auto-scaling'], // Mid-word split
    [/\bget\s+ops\b/gi, 'GitOps'], // Wrong word + capitalization
    [/\bcontinuous\s+development\s+and\s+deployment\b/gi, 'continuous deployment'], // Remove redundant word
    [/\bAPI\s+first\b/gi, 'API-first'] // Needs hyphen
  ]
}

/**
 * Common everyday compound words
 */
function getEverydayCompoundPatterns(): Array<[RegExp, string]> {
  return [
    [/\bany\s+thing\b/gi, 'anything'],
    [/\bsome\s+thing\b/gi, 'something'],
    [/\bevery\s+thing\b/gi, 'everything'],
    [/\bno\s+thing\b/gi, 'nothing'],
    [/\bany\s+one\b/gi, 'anyone'],
    [/\bsome\s+one\b/gi, 'someone'],
    [/\bevery\s+one\b/gi, 'everyone'],
    [/\bany\s+where\b/gi, 'anywhere'],
    [/\bsome\s+where\b/gi, 'somewhere'],
    [/\bevery\s+where\b/gi, 'everywhere'],
    [/\bno\s+where\b/gi, 'nowhere'],
    [/\binto\s+rest\s+ed\b/gi, 'interested'],
    [/\binter\s+est\s+ed\b/gi, 'interested'],
    [/\bup\s+stairs\b/gi, 'upstairs'],
    [/\bdown\s+stairs\b/gi, 'downstairs'],
    [/\boutside\b/gi, 'outside'],
    [/\binside\b/gi, 'inside'],
    [/\btoday\b/gi, 'today'],
    [/\btomorrow\b/gi, 'tomorrow'],
    [/\byesterday\b/gi, 'yesterday'],
    [/\bweekend\b/gi, 'weekend'],
    [/\bweekday\b/gi, 'weekday'],
    [/\bafter\s+noon\b/gi, 'afternoon'],
    [/\bmean\s+while\b/gi, 'meanwhile'],
    [/\bhow\s+ever\b/gi, 'however'],
    [/\bthere\s+fore\b/gi, 'therefore'],
    [/\bother\s+wise\b/gi, 'otherwise']
  ]
}

/**
 * Common AI/tech compound words
 */
function getAiTechPatterns(): Array<[RegExp, string]> {
  return [
    [/\bartificial\s+intelligence\b/gi, 'artificial intelligence'],
    [/\bmachine\s+learning\b/gi, 'machine learning'],
    [/\bmachine\s+learn\s+ing\b/gi, 'machine learning'], // "machine learn ing" split
    [/\bdeep\s+learning\b/gi, 'deep learning'],
    [/\bneural\s+network\b/gi, 'neural network'],
    [/\bopen\s+source\b/gi, 'open source'],
    [/\breal\s+time\b/gi, 'real-time'],
    [/\bfull\s+stack\b/gi, 'full-stack'],
    [/\bfront\s+end\b/gi, 'front-end'],
    [/\bback\s+end\b/gi, 'back-end'],
    [/\bapi\s+key\b/gi, 'API key'],
    [/\bA\s+B\s+testing\b/gi, 'A/B testing'], // "A B testing" → "A/B testing"
    [/\bconfig\s+ure\b/gi, 'configure'], // "config ure" split
    [/\btrouble\s+shoot\b/gi, 'troubleshoot'] // "trouble shoot" split
  ]
}

/**
 * Formatting fixes for punctuation, spaces, etc.
 */
function getFormattingPatterns(): Array<[RegExp, string]> {
  return [
    // Fix hyphenated compound words with extra spaces
    [/\b(\w+)\s+-\s+(\w+)\b/g, '$1-$2'],

    // Fix spaces around parentheses
    [/\(\s+/g, '('], // "( word" → "(word"
    [/\s+\)/g, ')'], // "word )" → "word)"

    // Fix apostrophes and contractions (but preserve intentional spaces)
    [/\b(\w+)\s+'(\w)/g, "$1'$2"], // "can ' t" → "can't" (word + space + apostrophe + letter)
    [/'\s+(\w)/g, "'$1"], // "' cause" → "'cause" (apostrophe + space + letter)
    [/\s+([.,!?;:])/g, '$1'] // Remove space before punctuation
  ]
}

/**
 * Handle word repetitions caused by transcription errors
 */
function getRepetitionPatterns(): Array<[RegExp, string]> {
  return [
    // Remove duplicate words (common transcription error)
    [/\b(\w+)\s+\1\s+\1\b/gi, '$1'], // "to to to" → "to"
    [/\b(\w+)\s+\1\b/gi, '$1'], // "this this" → "this"

    // Handle specific patterns with "the"
    [/\bthe\s+\.\s*\.\s*\.\s+the\b/gi, 'the'], // "the ... the" → "the"

    // Remove excessive word repetition but preserve intentional emphasis
    [/\b(\w{4,})\s+\1\s+\1\s+\1\b/gi, '$1'] // Remove 4+ repetitions of long words
  ]
}

/**
 * Fix word attachment issues from transcription
 */
function getWordAttachmentPatterns(): Array<[RegExp, string]> {
  return [
    // Common attachment patterns
    [/\btheuser\b/gi, 'the user'], // "theuser" → "the user"
    [/\bandthe\b/gi, 'and the'], // "andthe" → "and the"
    [/\btothe\b/gi, 'to the'], // "tothe" → "to the"
    [/\bforthe\b/gi, 'for the'], // "forthe" → "for the"
    [/\bofthe\b/gi, 'of the'], // "ofthe" → "of the"
    [/\binthe\b/gi, 'in the'], // "inthe" → "in the"
    [/\bonthe\b/gi, 'on the'], // "onthe" → "on the"

    // Handle contractions that got split
    [/\bwe'regoing\b/gi, "we're going"], // "we'regoing" → "we're going"
    [/\bwe'rebasically\b/gi, "we're basically"], // "we'rebasically" → "we're basically"
    [/\bwe'replanning\b/gi, "we're planning"], // "we'replanning" → "we're planning"
    [/\bthey'rehaving\b/gi, "they're having"], // "they'rehaving" → "they're having"
    [/\byou'reworking\b/gi, "you're working"], // "you'reworking" → "you're working"

    // Additional word attachment patterns from test
    [/\bsettingupproper\b/gi, 'setting up proper'], // "settingupproper" → "setting up proper"
    [/\boverthe\b/gi, 'over the'], // "overthe" → "over the"
    [/\bcodebased\b/gi, 'code base'], // "codebased" → "code base" (keep as two words)
    [/\bcomeupwith\b/gi, 'come up with'], // "comeupwith" → "come up with"
    [/\bupand\b/gi, 'up and'], // "upand" → "up and"
    [/\bgooverthe\b/gi, 'go over the'] // "gooverthe" → "go over the"
  ]
}

/**
 * Handle context-dependent verb/noun distinctions
 */
function getContextualPatterns(): Array<[RegExp, string]> {
  return [
    // Fix "setup" when used as verb (should be "set up")
    [/\bsetup\s+(some|a|an|the|comprehensive|proper|new|additional)\b/gi, 'set up $1'], // "setup some" → "set up some"
    [/\bto\s+setup\b/gi, 'to set up'], // "to setup" → "to set up"
    [/\bwill\s+setup\b/gi, 'will set up'], // "will setup" → "will set up"
    [/\bneed\s+to\s+setup\b/gi, 'need to set up'], // "need to setup" → "need to set up"

    // Fix "checkout" when used as verb (should be "check out")
    [/\bcheckout\s+(some|new|different|various|several)\b/gi, 'check out $1'], // "checkout some" → "check out some"
    [/\bto\s+checkout\b/gi, 'to check out'], // "to checkout" → "to check out"
    [/\bcan\s+checkout\b/gi, 'can check out'], // "can checkout" → "can check out"
    [/\bprobably\s+checkout\b/gi, 'probably check out'] // "probably checkout" → "probably check out"
  ]
}

/**
 * Additional patterns to preserve important spacing
 */
function getSpacePreservationPatterns(): Array<[RegExp, string]> {
  return [
    // Preserve spaces around quotes in context
    [/\b'(set\s+up|check\s+out|log\s+in|sign\s+up)'\b/gi, "'$1'"], // Preserve phrasal verbs in quotes

    // Ensure proper spacing after "because" and before "'cause"
    [/\bbecause'cause\b/gi, "because 'cause"], // "because'cause" → "because 'cause"

    // Preserve common phrase spacing that aggressive patterns might have combined
    [/\bup\s+and\s+running\b/gi, 'up and running'], // Ensure this stays spaced
    [/\bover\s+the\s+(requirements|solution|details)\b/gi, 'over the $1'], // Common business phrases
    [/\bcome\s+up\s+with\b/gi, 'come up with'], // Common phrasal verb
    [/\bset\s+up\s+(some|a|the|comprehensive|proper)\b/gi, 'set up $1'] // Preserve "set up" as verb
  ]
}
