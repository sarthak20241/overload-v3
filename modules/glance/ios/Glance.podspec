Pod::Spec.new do |s|
  s.name           = 'Glance'
  s.version        = '1.0.0'
  s.summary        = 'Feeds the widgets and the live workout card from the app.'
  s.description    = s.summary
  s.author         = 'Overload'
  s.homepage       = 'https://docs.expo.dev/modules/'
  s.platforms      = { :ios => '15.1' }
  s.source         = { git: '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'
  s.weak_frameworks = 'ActivityKit', 'WidgetKit'

  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES' }
  s.source_files = '**/*.{h,m,mm,swift}'
end
